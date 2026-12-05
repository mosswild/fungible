from __future__ import annotations

import os
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent.parent
DEFAULT_DATA_DIR = BASE_DIR / "data"


def _resolve_sqlite_path(url: str, fallback: Path) -> Path:
    if url.startswith("sqlite:////"):
        return Path("/" + url[len("sqlite:////"):])
    if url.startswith("sqlite:///"):
        return Path(url[len("sqlite:///"):])
    return fallback


DATABASE_URL = os.getenv("DATABASE_URL", f"sqlite:///{DEFAULT_DATA_DIR / 'snapshots.db'}")
DB_PATH = _resolve_sqlite_path(DATABASE_URL, DEFAULT_DATA_DIR / "snapshots.db")
DEMO_DB_PATH = DB_PATH.parent / "demo_snapshots.db"
MONARCH_SESSION_FILE = Path(
    os.getenv("MONARCH_SESSION_FILE", str(DB_PATH.parent / "monarch_session.json"))
)
SYNC_CRON_SCHEDULE = os.getenv("SYNC_CRON_SCHEDULE", "0 2 * * *")
STATIC_DIR = Path(os.getenv("STATIC_DIR", str(BASE_DIR / "frontend" / "dist")))
