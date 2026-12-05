from __future__ import annotations

import math
import sqlite3
from contextlib import contextmanager
from pathlib import Path
from typing import Iterator

from .config import DB_PATH, DEMO_DB_PATH
from .species import generate_species_defaults

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS accounts (
    account_id TEXT PRIMARY KEY,
    account_name TEXT NOT NULL,
    account_type TEXT DEFAULT 'investment',
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS holdings_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    snapshot_date TEXT NOT NULL,
    account_id TEXT NOT NULL,
    ticker TEXT NOT NULL,
    shares REAL NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(snapshot_date, account_id, ticker)
);

CREATE INDEX IF NOT EXISTS idx_holdings_date_ticker
ON holdings_history(snapshot_date, ticker);

CREATE INDEX IF NOT EXISTS idx_holdings_account_date
ON holdings_history(account_id, snapshot_date);

CREATE TABLE IF NOT EXISTS species_registry (
    ticker TEXT PRIMARY KEY,
    display_name TEXT NOT NULL,
    morphology TEXT NOT NULL CHECK(morphology IN ('AGARIC', 'CHANTERELLE', 'BRACKET', 'CORAL', 'MOREL', 'PUFFBALL', 'BOLETE', 'INKCAP', 'OYSTER', 'PARASOL')),
    palette_id TEXT NOT NULL,
    pattern TEXT NOT NULL CHECK(pattern IN ('SOLID', 'SPECKLED', 'RINGS', 'STRIATIONS', 'BIOLUMINESCENT', 'GRADIENT')),
    seed_x REAL NOT NULL,
    seed_y REAL NOT NULL,
    is_pinned BOOLEAN NOT NULL DEFAULT 0,
    reference_price REAL NOT NULL DEFAULT 1.0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE IF NOT EXISTS sync_metadata (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
);
"""


def get_db_path(demo: bool = False) -> Path:
    return DEMO_DB_PATH if demo else DB_PATH


def init_db(db_path: Path | None = None) -> None:
    target = db_path or DB_PATH
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=10.0)
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.execute("PRAGMA busy_timeout=5000;")
        conn.executescript(SCHEMA_SQL)
        cols = {row[1] for row in conn.execute("PRAGMA table_info(species_registry)").fetchall()}
        if "reference_price" not in cols:
            conn.execute(
                "ALTER TABLE species_registry ADD COLUMN reference_price REAL NOT NULL DEFAULT 1.0"
            )
        conn.commit()
    finally:
        conn.close()


@contextmanager
def get_connection(demo: bool = False, db_path: Path | None = None) -> Iterator[sqlite3.Connection]:
    target = db_path or get_db_path(demo)
    target.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(target), timeout=10.0)
    conn.row_factory = sqlite3.Row
    try:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA busy_timeout=5000;")
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def _pick_clustered_anchor(
    existing: list[tuple[float, float]],
    fallback_x: float,
    fallback_y: float,
) -> tuple[float, float]:
    """
    Place initial holdings in a tight central seed triangle, then seed every subsequent
    holding at the most open interior centroid between 3 (or 2) existing holdings so
    newcomers wedge directly between surrounding colonies and push them apart as they grow.
    """
    n = len(existing)
    if n == 0:
        return (0.50, 0.50)
    if n == 1:
        # Second holding sits tightly beside the first
        return (round(existing[0][0] + 0.09, 6), round(existing[0][1], 6))
    if n == 2:
        # Third holding forms a tight equilateral triangle tucked between the first two
        mx = (existing[0][0] + existing[1][0]) * 0.5
        my = (existing[0][1] + existing[1][1]) * 0.5
        return (round(mx, 6), round(my - 0.085, 6))

    # For holding #4+: strictly evaluate 3-vertex interior triangle centroids and always err
    # toward the centermost open 3-vertex seeding point of the cluster!
    mean_x = sum(p[0] for p in existing) / n
    mean_y = sum(p[1] for p in existing) / n

    candidates: list[tuple[float, float, float, float]] = []  # (cx, cy, dist_center, min_dist)
    for i in range(n):
        for j in range(i + 1, n):
            for k in range(j + 1, n):
                cx = (existing[i][0] + existing[j][0] + existing[k][0]) / 3.0
                cy = (existing[i][1] + existing[j][1] + existing[k][1]) / 3.0
                min_dist = min(math.hypot(cx - ex, cy - ey) for ex, ey in existing)
                dist_center = math.hypot(cx - mean_x, cy - mean_y)
                candidates.append((cx, cy, dist_center, min_dist))

    if not candidates:
        return (fallback_x, fallback_y)

    # Filter out centroids sitting right on top of an existing anchor, then pick the centermost 3-vertex point
    # (minimizing distance to the cluster center, with clearance as a light tie-breaker)
    max_clearance = max(c[3] for c in candidates)
    min_allowed = max(0.014, max_clearance * 0.35)
    valid = [c for c in candidates if c[3] >= min_allowed] or candidates

    best = min(valid, key=lambda c: c[2] - c[3] * 0.15)
    return (round(best[0], 6), round(best[1], 6))


def ensure_species_registered(
    conn: sqlite3.Connection,
    ticker: str,
    display_name: str | None = None,
    overrides: dict[str, object] | None = None,
    reference_price: float | None = None,
) -> dict[str, object]:
    normalized = ticker.strip().upper()
    row = conn.execute(
        "SELECT * FROM species_registry WHERE ticker = ?", (normalized,)
    ).fetchone()
    if row is not None:
        updated = False
        # Respect is_pinned; only refresh display_name if currently identical to ticker and we have a better one
        if (
            not row["is_pinned"]
            and display_name
            and row["display_name"] == normalized
            and display_name != normalized
        ):
            conn.execute(
                "UPDATE species_registry SET display_name = ?, updated_at = CURRENT_TIMESTAMP WHERE ticker = ?",
                (display_name, normalized),
            )
            updated = True
        if reference_price is not None and reference_price > 0:
            conn.execute(
                "UPDATE species_registry SET reference_price = ?, updated_at = CURRENT_TIMESTAMP WHERE ticker = ?",
                (round(float(reference_price), 4), normalized),
            )
            updated = True
        if updated:
            row = conn.execute(
                "SELECT * FROM species_registry WHERE ticker = ?", (normalized,)
            ).fetchone()
        return dict(row)

    defaults = generate_species_defaults(normalized, display_name)
    if not overrides or ("seed_x" not in overrides and "seed_y" not in overrides):
        existing_rows = conn.execute("SELECT seed_x, seed_y FROM species_registry").fetchall()
        existing_pts = [(float(r["seed_x"]), float(r["seed_y"])) for r in existing_rows]
        sx, sy = _pick_clustered_anchor(
            existing_pts, float(defaults["seed_x"]), float(defaults["seed_y"])
        )
        defaults["seed_x"] = sx
        defaults["seed_y"] = sy

    if overrides:
        defaults.update(overrides)

    ref_price = (
        round(float(reference_price), 4)
        if reference_price is not None and reference_price > 0
        else round(float(defaults.get("reference_price", 1.0)), 4)
    )

    conn.execute(
        """
        INSERT INTO species_registry
            (ticker, display_name, morphology, palette_id, pattern, seed_x, seed_y, is_pinned, reference_price)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            defaults["ticker"],
            defaults["display_name"],
            defaults["morphology"],
            defaults["palette_id"],
            defaults["pattern"],
            defaults["seed_x"],
            defaults["seed_y"],
            1 if defaults.get("is_pinned") else 0,
            ref_price,
        ),
    )
    created = conn.execute(
        "SELECT * FROM species_registry WHERE ticker = ?", (normalized,)
    ).fetchone()
    return dict(created)


def set_sync_meta(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        """
        INSERT INTO sync_metadata (key, value, updated_at)
        VALUES (?, ?, CURRENT_TIMESTAMP)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP
        """,
        (key, value),
    )


def get_sync_meta(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM sync_metadata").fetchall()
    return {row["key"]: row["value"] for row in rows}
