from __future__ import annotations

import io
import os
import tempfile
from pathlib import Path

from fastapi.testclient import TestClient

# Point DB to a temporary directory before importing app
_tmp = tempfile.TemporaryDirectory()
os.environ["DATABASE_URL"] = f"sqlite:///{Path(_tmp.name) / 'test_snapshots.db'}"
os.environ["MONARCH_SESSION_FILE"] = str(Path(_tmp.name) / "monarch_session.json")

from app.main import app  # noqa: E402


def test_health_and_palettes():
    with TestClient(app) as client:
        res = client.get("/api/health")
        assert res.status_code == 200
        assert res.json()["status"] == "ok"

        pal = client.get("/api/palettes").json()
        assert len(pal["morphologies"]) == 10
        assert len(pal["palettes"]) == 12
        assert len(pal["patterns"]) == 6


def test_demo_timeline_and_account_filtering():
    with TestClient(app) as client:
        res = client.get("/api/timeline?demo=true")
        assert res.status_code == 200
        data = res.json()
        assert len(data["dates"]) > 50
        assert "VTI" in data["species"]
        assert len(data["accounts"]) == 3

        latest_date = data["dates"][-1]
        vti_all = data["holdings_by_date"][latest_date]["VTI"]

        # Filter to Taxable Brokerage only -> VTI shares should be strictly less than combined
        res_tax = client.get("/api/timeline?demo=true&account_id=acct_taxable")
        assert res_tax.status_code == 200
        vti_tax = res_tax.json()["holdings_by_date"][latest_date]["VTI"]
        assert 0 < vti_tax < vti_all


def test_species_update_and_pinning():
    with TestClient(app) as client:
        res = client.post(
            "/api/species/VTI?demo=true",
            json={
                "morphology": "MOREL",
                "palette_id": "amethyst-forest",
                "pattern": "RINGS",
                "is_pinned": True,
            },
        )
        assert res.status_code == 200
        sp = res.json()["species"]
        assert sp["morphology"] == "MOREL"
        assert sp["palette_id"] == "amethyst-forest"
        assert sp["pattern"] == "RINGS"
        assert sp["is_pinned"] is True


def test_csv_import_and_holding_detail():
    with TestClient(app) as client:
        csv_content = (
            "date,ticker,shares,account_id,account_name,display_name\n"
            "2025-01-01,VTI,100.5,acct1,My Brokerage,Vanguard Total Stock\n"
            "2025-02-01,VTI,125.0,acct1,My Brokerage,Vanguard Total Stock\n"
            "2025-02-01,VXUS,50.0,acct1,My Brokerage,Vanguard International\n"
        )
        res = client.post(
            "/api/import/csv",
            files={"file": ("history.csv", io.BytesIO(csv_content.encode("utf-8")), "text/csv")},
        )
        assert res.status_code == 200
        assert res.json()["imported_rows"] == 3

        detail = client.get("/api/holdings/VTI?demo=false")
        assert detail.status_code == 200
        body = detail.json()
        assert len(body["history"]) == 2
        assert body["history"][1]["delta"] == 24.5
