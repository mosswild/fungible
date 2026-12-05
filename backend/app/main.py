from __future__ import annotations

import csv
import io
from contextlib import asynccontextmanager
from typing import Any

from fastapi import FastAPI, File, HTTPException, Query, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .config import STATIC_DIR, SYNC_CRON_SCHEDULE
from .database import ensure_species_registered, get_connection, init_db
from .demo_data import seed_demo_database
from .monarch_client import get_monarch_status, login_monarch, sync_monarch_holdings
from .scheduler import start_scheduler, stop_scheduler
from .species import MORPHOLOGIES, MORPHOLOGY_IDS, PALETTE_IDS, PALETTES, PATTERN_IDS, PATTERNS


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db()
    seed_demo_database()
    start_scheduler()
    yield
    stop_scheduler()


app = FastAPI(
    title="The Substrate Network",
    version="1.0.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class SpeciesUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, min_length=1, max_length=120)
    morphology: str | None = None
    palette_id: str | None = None
    pattern: str | None = None
    is_pinned: bool | None = None


class MonarchLoginRequest(BaseModel):
    email: str = Field(..., min_length=3)
    password: str = Field(..., min_length=1)
    mfa_secret_key: str | None = None
    mfa_code: str | None = None


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    with get_connection(demo=False) as conn:
        live_rows = conn.execute("SELECT COUNT(*) AS c FROM holdings_history").fetchone()["c"]
    return {
        "status": "ok",
        "has_live_data": live_rows > 0,
        "sync_cron_schedule": SYNC_CRON_SCHEDULE,
    }


@app.get("/api/palettes")
def get_palettes() -> dict[str, Any]:
    return {
        "morphologies": MORPHOLOGIES,
        "palettes": PALETTES,
        "patterns": PATTERNS,
    }


@app.get("/api/accounts")
def list_accounts(demo: bool = Query(default=False)) -> dict[str, Any]:
    with get_connection(demo=demo) as conn:
        rows = conn.execute(
            "SELECT account_id, account_name, account_type FROM accounts ORDER BY account_name"
        ).fetchall()
        return {"accounts": [dict(r) for r in rows]}


@app.get("/api/timeline")
def get_timeline(
    demo: bool = Query(default=False),
    account_id: str | None = Query(default=None),
) -> dict[str, Any]:
    """Return all dates, accounts, aggregated share counts per date+ticker, and species metadata."""
    with get_connection(demo=demo) as conn:
        accounts = [
            dict(r)
            for r in conn.execute(
                "SELECT account_id, account_name, account_type FROM accounts ORDER BY account_name"
            ).fetchall()
        ]

        if account_id:
            rows = conn.execute(
                """
                SELECT snapshot_date, ticker, SUM(shares) AS shares
                FROM holdings_history
                WHERE account_id = ?
                GROUP BY snapshot_date, ticker
                ORDER BY snapshot_date ASC, ticker ASC
                """,
                (account_id,),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT snapshot_date, ticker, SUM(shares) AS shares
                FROM holdings_history
                GROUP BY snapshot_date, ticker
                ORDER BY snapshot_date ASC, ticker ASC
                """
            ).fetchall()

        dates_set: list[str] = []
        seen_dates: set[str] = set()
        holdings_by_date: dict[str, dict[str, float]] = {}
        active_tickers: set[str] = set()

        for r in rows:
            d = r["snapshot_date"]
            t = r["ticker"]
            s = round(float(r["shares"]), 6)
            if d not in seen_dates:
                seen_dates.add(d)
                dates_set.append(d)
                holdings_by_date[d] = {}
            holdings_by_date[d][t] = s
            active_tickers.add(t)

        # Ensure every ticker has a species_registry entry
        species_map: dict[str, dict[str, Any]] = {}
        for t in sorted(active_tickers):
            sp = ensure_species_registered(conn, t)
            sp["is_pinned"] = bool(sp["is_pinned"])
            species_map[t] = sp

        return {
            "demo": demo,
            "account_id": account_id,
            "dates": dates_set,
            "accounts": accounts,
            "holdings_by_date": holdings_by_date,
            "species": species_map,
        }


@app.get("/api/holdings/{ticker}")
def get_holding_detail(
    ticker: str,
    demo: bool = Query(default=False),
    account_id: str | None = Query(default=None),
) -> dict[str, Any]:
    normalized = ticker.strip().upper()
    with get_connection(demo=demo) as conn:
        if account_id:
            series_rows = conn.execute(
                """
                SELECT snapshot_date, SUM(shares) AS shares
                FROM holdings_history
                WHERE ticker = ? AND account_id = ?
                GROUP BY snapshot_date
                ORDER BY snapshot_date ASC
                """,
                (normalized, account_id),
            ).fetchall()
        else:
            series_rows = conn.execute(
                """
                SELECT snapshot_date, SUM(shares) AS shares
                FROM holdings_history
                WHERE ticker = ?
                GROUP BY snapshot_date
                ORDER BY snapshot_date ASC
                """,
                (normalized,),
            ).fetchall()

        if not series_rows:
            raise HTTPException(status_code=404, detail=f"No history found for ticker '{normalized}'")

        species = ensure_species_registered(conn, normalized)
        species["is_pinned"] = bool(species["is_pinned"])

        # Compute share deltas & accumulation velocity (Δshares / Δdays)
        history: list[dict[str, Any]] = []
        prev_shares: float | None = None
        for r in series_rows:
            shares = round(float(r["shares"]), 6)
            delta = round(shares - prev_shares, 6) if prev_shares is not None else 0.0
            history.append(
                {
                    "date": r["snapshot_date"],
                    "shares": shares,
                    "delta": delta,
                }
            )
            prev_shares = shares

        # Latest per-account breakdown
        latest_date = series_rows[-1]["snapshot_date"]
        breakdown_rows = conn.execute(
            """
            SELECT h.account_id, COALESCE(a.account_name, h.account_id) AS account_name, h.shares
            FROM holdings_history h
            LEFT JOIN accounts a ON a.account_id = h.account_id
            WHERE h.ticker = ? AND h.snapshot_date = ?
            ORDER BY h.shares DESC
            """,
            (normalized, latest_date),
        ).fetchall()

        return {
            "ticker": normalized,
            "species": species,
            "history": history,
            "account_breakdown": [dict(r) for r in breakdown_rows],
        }


@app.post("/api/species/{ticker}")
def update_species(
    ticker: str,
    payload: SpeciesUpdateRequest,
    demo: bool = Query(default=False),
) -> dict[str, Any]:
    normalized = ticker.strip().upper()
    if payload.morphology is not None and payload.morphology not in MORPHOLOGY_IDS:
        raise HTTPException(status_code=400, detail=f"Invalid morphology: {payload.morphology}")
    if payload.palette_id is not None and payload.palette_id not in PALETTE_IDS:
        raise HTTPException(status_code=400, detail=f"Invalid palette_id: {payload.palette_id}")
    if payload.pattern is not None and payload.pattern not in PATTERN_IDS:
        raise HTTPException(status_code=400, detail=f"Invalid pattern: {payload.pattern}")

    with get_connection(demo=demo) as conn:
        current = ensure_species_registered(conn, normalized)
        new_display = payload.display_name if payload.display_name is not None else current["display_name"]
        new_morph = payload.morphology if payload.morphology is not None else current["morphology"]
        new_palette = payload.palette_id if payload.palette_id is not None else current["palette_id"]
        new_pattern = payload.pattern if payload.pattern is not None else current["pattern"]
        new_pinned = (
            1 if payload.is_pinned else 0
            if payload.is_pinned is not None
            else int(current["is_pinned"])
        )

        conn.execute(
            """
            UPDATE species_registry
            SET display_name = ?,
                morphology = ?,
                palette_id = ?,
                pattern = ?,
                is_pinned = ?,
                updated_at = CURRENT_TIMESTAMP
            WHERE ticker = ?
            """,
            (new_display, new_morph, new_palette, new_pattern, new_pinned, normalized),
        )
        updated = dict(
            conn.execute("SELECT * FROM species_registry WHERE ticker = ?", (normalized,)).fetchone()
        )
        updated["is_pinned"] = bool(updated["is_pinned"])
        return {"species": updated}


@app.post("/api/import/csv")
async def import_csv_history(file: UploadFile = File(...)) -> dict[str, Any]:
    """
    Import historical share balances from CSV.
    Expected columns (case-insensitive):
      date (YYYY-MM-DD), ticker, shares [, account_id, account_name, display_name]
    """
    raw = await file.read()
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=400, detail="CSV must be UTF-8 encoded") from exc

    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise HTTPException(status_code=400, detail="CSV file is empty or missing headers")

    norm_fields = {f.strip().lower(): f for f in reader.fieldnames if f}
    required = {"date", "ticker", "shares"}
    if not required.issubset(norm_fields.keys()):
        raise HTTPException(
            status_code=400,
            detail=f"CSV must include columns: date, ticker, shares (found: {', '.join(norm_fields.keys())})",
        )

    imported = 0
    tickers_seen: set[str] = set()

    with get_connection(demo=False) as conn:
        for row in reader:
            snap_date = (row.get(norm_fields["date"]) or "").strip()
            ticker = (row.get(norm_fields["ticker"]) or "").strip().upper()
            shares_raw = (row.get(norm_fields["shares"]) or "").strip()
            if not snap_date or not ticker or not shares_raw:
                continue
            try:
                shares = float(shares_raw)
            except ValueError:
                continue
            if shares < 0:
                continue

            acc_id = (
                row.get(norm_fields["account_id"]).strip()
                if "account_id" in norm_fields and row.get(norm_fields["account_id"])
                else "csv_import"
            )
            acc_name = (
                row.get(norm_fields["account_name"]).strip()
                if "account_name" in norm_fields and row.get(norm_fields["account_name"])
                else (acc_id if acc_id != "csv_import" else "Imported Portfolio")
            )
            display_name = (
                row.get(norm_fields["display_name"]).strip()
                if "display_name" in norm_fields and row.get(norm_fields["display_name"])
                else None
            )

            conn.execute(
                """
                INSERT INTO accounts (account_id, account_name, account_type)
                VALUES (?, ?, 'investment')
                ON CONFLICT(account_id) DO UPDATE SET account_name = excluded.account_name
                """,
                (acc_id, acc_name),
            )
            ref_price: float | None = None
            for price_col in ("reference_price", "price", "share_price"):
                if price_col in norm_fields and row.get(norm_fields[price_col]):
                    try:
                        p_val = float(row[norm_fields[price_col]])
                        if p_val > 0:
                            ref_price = p_val
                            break
                    except ValueError:
                        pass

            ensure_species_registered(conn, ticker, display_name, reference_price=ref_price)
            conn.execute(
                """
                INSERT INTO holdings_history (snapshot_date, account_id, ticker, shares)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(snapshot_date, account_id, ticker)
                DO UPDATE SET shares = excluded.shares
                """,
                (snap_date, acc_id, ticker, round(shares, 6)),
            )
            imported += 1
            tickers_seen.add(ticker)

    return {
        "imported_rows": imported,
        "tickers": sorted(tickers_seen),
    }


@app.get("/api/monarch/status")
def monarch_status() -> dict[str, Any]:
    status = get_monarch_status()
    status["sync_cron_schedule"] = SYNC_CRON_SCHEDULE
    return status


@app.post("/api/monarch/login")
async def monarch_login(payload: MonarchLoginRequest) -> dict[str, Any]:
    try:
        return await login_monarch(
            email=payload.email,
            password=payload.password,
            mfa_secret_key=payload.mfa_secret_key,
            mfa_code=payload.mfa_code,
        )
    except Exception as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/monarch/sync")
async def monarch_sync() -> dict[str, Any]:
    return await sync_monarch_holdings()


# Serve compiled React frontend in single-container production mode
if STATIC_DIR.exists() and (STATIC_DIR / "index.html").exists():
    assets_dir = STATIC_DIR / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str):
        candidate = STATIC_DIR / full_path
        if full_path and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(STATIC_DIR / "index.html"))
