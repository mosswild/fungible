from __future__ import annotations

import math
from datetime import date, timedelta

from .config import DEMO_DB_PATH
from .database import ensure_species_registered, get_connection, init_db

DEMO_ACCOUNTS = [
    ("acct_taxable", "Taxable Brokerage", "brokerage"),
    ("acct_roth", "Roth IRA", "retirement"),
    ("acct_401k", "401(k) Plan", "retirement"),
]

# Ordered strictly by chronological appearance so `_pick_clustered_anchor` places each
# newly introduced holding into the best interior pocket between existing holdings!
DEMO_SPECIES = {
    "VTI": {
        "display_name": "Vanguard Total Stock Market ETF",
        "morphology": "AGARIC",
        "palette_id": "solar-spore",
        "pattern": "BIOLUMINESCENT",
        "reference_price": 290.0,
    },
    "TDF": {
        "display_name": "Target Date 2055 Index Fund",
        "morphology": "CHANTERELLE",
        "palette_id": "amethyst-forest",
        "pattern": "GRADIENT",
        "reference_price": 44.0,
    },
    "VXUS": {
        "display_name": "Vanguard Total International Stock ETF",
        "morphology": "BOLETE",
        "palette_id": "bioluminescent-abyss",
        "pattern": "SPECKLED",
        "reference_price": 64.0,
    },
    "SCHB": {
        "display_name": "Schwab U.S. Broad Market ETF",
        "morphology": "PUFFBALL",
        "palette_id": "sanguine-cap",
        "pattern": "SOLID",
        "reference_price": 23.5,
    },
    "BND": {
        "display_name": "Vanguard Total Bond Market ETF",
        "morphology": "MOREL",
        "palette_id": "lichen-frost",
        "pattern": "STRIATIONS",
        "reference_price": 73.0,
    },
    "SCHD": {
        "display_name": "Schwab U.S. Dividend Equity ETF",
        "morphology": "BRACKET",
        "palette_id": "verdant-canopy",
        "pattern": "RINGS",
        "reference_price": 85.0,
    },
    "QQQM": {
        "display_name": "Invesco NASDAQ 100 ETF",
        "morphology": "PARASOL",
        "palette_id": "deep-sea-vent",
        "pattern": "BIOLUMINESCENT",
        "reference_price": 215.0,
    },
    "AVUV": {
        "display_name": "Avantis U.S. Small Cap Value ETF",
        "morphology": "CORAL",
        "palette_id": "spore-glow",
        "pattern": "BIOLUMINESCENT",
        "reference_price": 96.0,
    },
    "VNQ": {
        "display_name": "Vanguard Real Estate Index ETF",
        "morphology": "OYSTER",
        "palette_id": "terracotta-strata",
        "pattern": "RINGS",
        "reference_price": 92.0,
    },
}


def seed_demo_database(force: bool = False) -> None:
    """Populate a realistic 3-year biweekly demo portfolio in demo_snapshots.db."""
    init_db(DEMO_DB_PATH)
    with get_connection(demo=True) as conn:
        existing = conn.execute("SELECT COUNT(*) AS c FROM holdings_history").fetchone()["c"]
        if existing > 0 and not force:
            # Backfill reference_price on existing demo DBs without overwriting user customizations
            for ticker, cfg in DEMO_SPECIES.items():
                conn.execute(
                    "UPDATE species_registry SET reference_price = ? WHERE ticker = ? AND reference_price = 1.0",
                    (cfg["reference_price"], ticker),
                )
            return

        if force:
            conn.execute("DELETE FROM holdings_history")
            conn.execute("DELETE FROM accounts")
            conn.execute("DELETE FROM species_registry")

        for acc_id, acc_name, acc_type in DEMO_ACCOUNTS:
            conn.execute(
                """
                INSERT OR REPLACE INTO accounts (account_id, account_name, account_type)
                VALUES (?, ?, ?)
                """,
                (acc_id, acc_name, acc_type),
            )

        for ticker, cfg in DEMO_SPECIES.items():
            ensure_species_registered(conn, ticker, cfg["display_name"], overrides=cfg)

        # Generate ~8 years of biweekly snapshots (207 snapshots: Jan 2019 -> Nov 2026)
        start = date(2019, 1, 4)
        total_steps = 207
        dates = [start + timedelta(days=14 * i) for i in range(total_steps)]

        # Start simple in Jan 2019 with just VTI + TDF, then introduce new holdings organically over the 8 years
        balances: dict[tuple[str, str], float] = {
            ("acct_taxable", "VTI"): 42.0,
            ("acct_roth", "VTI"): 24.0,
            ("acct_401k", "TDF"): 35.0,
        }

        rows_to_insert: list[tuple[str, str, str, float]] = []

        for step, snap_date in enumerate(dates):
            iso = snap_date.isoformat()
            yr = snap_date.year
            is_quarter_end = (step % 6 == 5)
            # Simulate realistic multi-year macro buying bursts (2020 dip, 2022 bear, 2025 dip)
            bear_buy_window = (
                (30 <= step <= 37)  # Spring 2020 dip
                or (82 <= step <= 96)  # 2022 bear market
                or (162 <= step <= 170)  # Spring 2025 pullback
            )
            calm_plateau = (
                (14 <= step <= 22)
                or (54 <= step <= 66)
                or (120 <= step <= 132)
            )
            career_scale = 0.7 + 0.08 * (yr - 2019)

            if step > 0:
                # VTI: steady accumulation from Day 1
                vti_tax_inc = (3.8 if not calm_plateau else 0.9) * career_scale
                if bear_buy_window:
                    vti_tax_inc += 14.5 * career_scale
                if is_quarter_end:
                    vti_tax_inc += 4.2 * career_scale
                balances[("acct_taxable", "VTI")] += vti_tax_inc

                vti_roth_inc = (2.2 if not calm_plateau else 0.6) * career_scale
                if bear_buy_window:
                    vti_roth_inc += 7.0 * career_scale
                if is_quarter_end:
                    vti_roth_inc += 2.1 * career_scale
                balances[("acct_roth", "VTI")] += vti_roth_inc

                # TDF: regular 401k paycheck contributions from Day 1
                balances[("acct_401k", "TDF")] += (3.4 + (1.1 if is_quarter_end else 0.0)) * career_scale

                # Jul 2019 (step 14): VXUS introduced for international exposure
                if step == 14:
                    balances[("acct_taxable", "VXUS")] = 32.0
                    balances[("acct_roth", "VXUS")] = 18.0
                elif step > 14:
                    vxus_inc = (2.8 + (5.0 if bear_buy_window else 0.0) + (1.9 if is_quarter_end else 0.0)) * career_scale
                    balances[("acct_taxable", "VXUS")] += vxus_inc
                    balances[("acct_roth", "VXUS")] += (1.4 + (1.0 if is_quarter_end else 0.0)) * career_scale

                # Apr 2020 (step 33): SCHB bought during Spring 2020 dip, then harvested to 0 in Nov 2025 (step 178)
                if step == 33:
                    balances[("acct_taxable", "SCHB")] = 35.0
                elif 33 < step < 178:
                    balances[("acct_taxable", "SCHB")] += 1.35 * career_scale
                elif step == 178:
                    harvested = balances.get(("acct_taxable", "SCHB"), 0.0)
                    balances[("acct_taxable", "SCHB")] = 0.0
                    balances[("acct_taxable", "VTI")] += round(harvested * 0.45, 2)

                # Nov 2020 (step 48): BND added to 401k
                if step == 48:
                    balances[("acct_401k", "BND")] = 40.0
                elif step > 48:
                    balances[("acct_401k", "BND")] += (1.3 + (0.7 if (step % 2 == 0) else 0.0)) * career_scale

                # Aug 2021 (step 68): SCHD dividend sleeve added
                if step == 68:
                    balances[("acct_taxable", "SCHD")] = 45.0
                elif step > 68:
                    schd_inc = (1.8 + (8.0 if is_quarter_end else 0.0) + (3.6 if bear_buy_window else 0.0)) * career_scale
                    balances[("acct_taxable", "SCHD")] += schd_inc

                # Jun 2022 (step 90): QQQM added during 2022 bear market
                if step == 90:
                    balances[("acct_roth", "QQQM")] = 28.0
                elif step > 90:
                    qqqm_inc = (2.6 + (5.2 if bear_buy_window else 0.0) + (1.2 if is_quarter_end else 0.0)) * career_scale
                    balances[("acct_roth", "QQQM")] += qqqm_inc

                # May 2023 (step 114): AVUV small-cap value tilt added
                if step == 114:
                    balances[("acct_roth", "AVUV")] = 30.0
                elif step > 114:
                    avuv_inc = (1.6 + 1.0 * (0.5 + 0.5 * math.sin(step * 0.35))) * career_scale
                    if bear_buy_window:
                        avuv_inc += 3.2 * career_scale
                    balances[("acct_roth", "AVUV")] += avuv_inc

                # Sep 2024 (step 148): VNQ REIT sleeve added
                if step == 148:
                    balances[("acct_taxable", "VNQ")] = 38.0
                elif step > 148:
                    balances[("acct_taxable", "VNQ")] += (1.2 + (2.8 if is_quarter_end else 0.0)) * career_scale

            for (acc_id, ticker), shares in balances.items():
                rows_to_insert.append((iso, acc_id, ticker, round(shares, 4)))

        conn.executemany(
            """
            INSERT OR REPLACE INTO holdings_history (snapshot_date, account_id, ticker, shares)
            VALUES (?, ?, ?, ?)
            """,
            rows_to_insert,
        )
