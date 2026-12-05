from __future__ import annotations

import logging
from datetime import date, datetime, timezone
from typing import Any

from .config import MONARCH_SESSION_FILE
from .database import ensure_species_registered, get_connection, get_sync_meta, set_sync_meta

logger = logging.getLogger(__name__)

# Tickers / security types that represent liquid cash or non-equity sweeps and must be excluded
CASH_TICKERS = {
    "",
    "USD",
    "CASH",
    "CUR:USD",
    "CORE",
    "FDRXX",
    "SPAXX",
    "VMFXX",
    "SWVXX",
    "FZFXX",
    "FCASH",
    "MMF",
    "QACDS",
}

CASH_SECURITY_TYPES = {"cash", "currency", "money_market", "cash_equivalent"}


def _import_monarch_class():
    try:
        from monarchmoney import MonarchMoney  # type: ignore

        return MonarchMoney
    except Exception as exc:
        raise RuntimeError(
            "monarchmoneycommunity is not installed or failed to import."
        ) from exc


def _is_cash_holding(holding: dict[str, Any], security: dict[str, Any]) -> bool:
    ticker = (security.get("ticker") or holding.get("ticker") or "").strip().upper()
    if not ticker or ticker in CASH_TICKERS or ticker.startswith("CUR:"):
        return True
    sec_type = (security.get("type") or holding.get("type") or "").strip().lower()
    if sec_type in CASH_SECURITY_TYPES:
        return True
    name = (security.get("name") or holding.get("name") or "").strip().lower()
    if "cash" in name and ("sweep" in name or "money market" in name or name == "u.s. dollar"):
        return True
    return False


def get_monarch_status() -> dict[str, Any]:
    session_exists = MONARCH_SESSION_FILE.exists()
    with get_connection(demo=False) as conn:
        meta = get_sync_meta(conn)
    return {
        "session_exists": session_exists,
        "session_file": str(MONARCH_SESSION_FILE),
        "last_sync_at": meta.get("last_sync_at"),
        "last_sync_status": meta.get("last_sync_status"),
        "last_sync_message": meta.get("last_sync_message"),
    }


async def login_monarch(
    email: str,
    password: str,
    mfa_secret_key: str | None = None,
    mfa_code: str | None = None,
) -> dict[str, Any]:
    MonarchMoney = _import_monarch_class()
    MONARCH_SESSION_FILE.parent.mkdir(parents=True, exist_ok=True)
    mm = MonarchMoney(session_file=str(MONARCH_SESSION_FILE))

    if mfa_code:
        # Attempt interactive MFA code login
        await mm.multi_factor_authenticate(email, password, mfa_code)
    else:
        await mm.login(
            email=email,
            password=password,
            use_saved_session=False,
            save_session=True,
            mfa_secret_key=mfa_secret_key or None,
        )

    mm.save_session(str(MONARCH_SESSION_FILE))
    return {"authenticated": True, "session_file": str(MONARCH_SESSION_FILE)}


async def sync_monarch_holdings() -> dict[str, Any]:
    """Pull current share counts from Monarch Money and persist to SQLite."""
    now_iso = datetime.now(timezone.utc).isoformat()
    today_iso = date.today().isoformat()

    if not MONARCH_SESSION_FILE.exists():
        msg = "No Monarch Money session found. Sign in via Settings first."
        with get_connection(demo=False) as conn:
            set_sync_meta(conn, "last_sync_at", now_iso)
            set_sync_meta(conn, "last_sync_status", "skipped")
            set_sync_meta(conn, "last_sync_message", msg)
        return {"status": "skipped", "message": msg, "records": 0}

    try:
        MonarchMoney = _import_monarch_class()
        mm = MonarchMoney(session_file=str(MONARCH_SESSION_FILE))
        mm.load_session(str(MONARCH_SESSION_FILE))

        accounts_payload = await mm.get_accounts()
        accounts = accounts_payload.get("accounts", []) if isinstance(accounts_payload, dict) else []

        investment_accounts = []
        for acc in accounts:
            acc_type = ((acc.get("type") or {}).get("name") or "").lower()
            acc_subtype = ((acc.get("subtype") or {}).get("name") or "").lower()
            if acc.get("isHidden"):
                continue
            if acc_type in {"brokerage", "investment", "retirement"} or any(
                k in acc_subtype for k in ("brokerage", "ira", "401k", "403b", "hsa", "stock", "529")
            ):
                investment_accounts.append(acc)

        total_records = 0
        synced_tickers: set[str] = set()

        with get_connection(demo=False) as conn:
            for acc in investment_accounts:
                account_id = str(acc.get("id"))
                account_name = acc.get("displayName") or acc.get("name") or account_id
                acc_type = ((acc.get("type") or {}).get("name") or "investment").lower()

                conn.execute(
                    """
                    INSERT INTO accounts (account_id, account_name, account_type, updated_at)
                    VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                    ON CONFLICT(account_id) DO UPDATE SET
                        account_name = excluded.account_name,
                        account_type = excluded.account_type,
                        updated_at = CURRENT_TIMESTAMP
                    """,
                    (account_id, account_name, acc_type),
                )

                holdings_payload = await mm.get_account_holdings(account_id)
                edges = (
                    (holdings_payload or {})
                    .get("portfolio", {})
                    .get("aggregateHoldings", {})
                    .get("edges", [])
                )

                seen_tickers_in_account: set[str] = set()
                for edge in edges:
                    node = edge.get("node") or {}
                    security = node.get("security") or {}
                    if _is_cash_holding(node, security):
                        continue

                    ticker = (security.get("ticker") or node.get("ticker") or "").strip().upper()
                    display_name = security.get("name") or ticker
                    quantity = node.get("quantity")
                    if quantity is None:
                        continue
                    try:
                        shares = float(quantity)
                    except (TypeError, ValueError):
                        continue
                    if shares < 0:
                        continue

                    seen_tickers_in_account.add(ticker)
                    synced_tickers.add(ticker)

                    # Extract a single reference share price for cross-holding normalization (never displayed as $)
                    ref_price: float | None = None
                    raw_price = security.get("currentPrice") or security.get("closingPrice")
                    if raw_price is not None:
                        try:
                            p_val = float(raw_price)
                            if p_val > 0:
                                ref_price = p_val
                        except (TypeError, ValueError):
                            pass
                    if ref_price is None and shares > 0 and node.get("totalValue") is not None:
                        try:
                            tv = float(node["totalValue"])
                            if tv > 0:
                                ref_price = tv / shares
                        except (TypeError, ValueError):
                            pass

                    ensure_species_registered(conn, ticker, display_name, reference_price=ref_price)

                    conn.execute(
                        """
                        INSERT INTO holdings_history (snapshot_date, account_id, ticker, shares)
                        VALUES (?, ?, ?, ?)
                        ON CONFLICT(snapshot_date, account_id, ticker)
                        DO UPDATE SET shares = excluded.shares
                        """,
                        (today_iso, account_id, ticker, round(shares, 6)),
                    )
                    total_records += 1

                # Record 0.00 shares for previously held tickers in this account that were fully sold/harvested
                prev_rows = conn.execute(
                    """
                    SELECT DISTINCT ticker FROM holdings_history
                    WHERE account_id = ? AND snapshot_date < ?
                    """,
                    (account_id, today_iso),
                ).fetchall()
                for prev in prev_rows:
                    t = prev["ticker"]
                    if t not in seen_tickers_in_account:
                        conn.execute(
                            """
                            INSERT INTO holdings_history (snapshot_date, account_id, ticker, shares)
                            VALUES (?, ?, ?, 0.0)
                            ON CONFLICT(snapshot_date, account_id, ticker)
                            DO UPDATE SET shares = 0.0
                            """,
                            (today_iso, account_id, t),
                        )

            msg = f"Synced {total_records} positions across {len(investment_accounts)} accounts ({len(synced_tickers)} tickers)."
            set_sync_meta(conn, "last_sync_at", now_iso)
            set_sync_meta(conn, "last_sync_status", "success")
            set_sync_meta(conn, "last_sync_message", msg)

        return {
            "status": "success",
            "message": msg,
            "records": total_records,
            "accounts": len(investment_accounts),
            "tickers": sorted(synced_tickers),
        }
    except Exception as exc:
        logger.exception("Monarch Money sync failed")
        msg = f"Sync error: {exc}"
        with get_connection(demo=False) as conn:
            set_sync_meta(conn, "last_sync_at", now_iso)
            set_sync_meta(conn, "last_sync_status", "error")
            set_sync_meta(conn, "last_sync_message", msg)
        return {"status": "error", "message": msg, "records": 0}
