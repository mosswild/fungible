<p align="center">
  <img src="docs/logo.png" alt="Fungible Logo" width="140" />
</p>

<h1 align="center">Fungible</h1>

<p align="center">
  A self-hosted, privacy-first portfolio accumulation visualizer that tracks <strong>share counts only</strong> (zero <code>$</code> fiat balances displayed in UI and zero cloud telemetry) and renders your holdings as a living Pacific Northwest forest floor and 2.5D subterranean mycelial network.
</p>

<p align="center">
  <strong><a href="https://mosswild.github.io/fungible/">Explore the Live Interactive Demo →</a></strong>
</p>

![Fungible Top-Down Forest Floor — Day Mode](docs/screenshots/forest-floor-day.png)

## Screenshots

### Top-Down Forest Floor (Day & Night Modes)

| Day Mode (Warm Twilight PNW) | Night Mode (Bioluminescent Deep-Forest) |
| --- | --- |
| ![Forest Floor Day Mode](docs/screenshots/forest-floor-day.png) | ![Forest Floor Night Mode](docs/screenshots/forest-floor-night.png) |

### 2.5D Ant-Farm Mycelial View

| Day Mode (`Hierarchy` Branching) | Night Mode (`Organic` Branching) |
| --- | --- |
| ![2.5D Ant-Farm Day Mode](docs/screenshots/ant-farm-day.png) | ![2.5D Ant-Farm Night Mode](docs/screenshots/ant-farm-night.png) |

### Species Customizer & Data Sources

| Species Customizer (10 Morphologies × 12 Palettes) | Monarch Money Sync & CSV Import |
| --- | --- |
| ![Species Customizer](docs/screenshots/species-customizer.png) | ![Sync and CSV Modal](docs/screenshots/sync-csv-modal.png) |

## Highlights

- **Day & Night Woodland Modes:** Toggle between warm twilight Pacific Northwest daylight (sunlit clearing, streaming sunbeams, drifting dust motes) and bioluminescent deep-forest night (glowing caps, fireflies, valley mist).
- **Top-Down Infinite Forest Floor:** Watertight soap-bubble Voronoi territories over a modular 32-bit mossy forest floor (ferns, fallen logs, rare mossy stumps) with wind-swaying canopy shade, 30 hand-crafted mushroom growth variants across 10 morphologies × 12 palettes, organic single/pair/trio clustering, and a floating holdings index.
- **Fixed Reference-Price Normalization:** Bubble areas and uncapped mushroom counts scale consistently across low- and high-priced tickers using a hidden reference price weight — never displaying fiat dollar balances.
- **2.5D Ant-Farm Mycelial View:** Click any holding to inspect its subterranean root system growing through stepped geological soil strata and 16-bit buried inclusions, with 4 live branching styles (`Hierarchy`, `Organic`, `Spine`, `Strata`), 5-year / 4-month vertical zoom + auto-scroll, and a collapsible docked share chart.
- **Monarch-Style Timeframes & 60fps Playback:** Scrub or play smoothly across `1M`, `3M`, `6M`, `YTD`, `1Y`, and `ALL` with continuous frame interpolation.

## Quick Start (Docker Compose)

```bash
docker compose up -d --build
```

Then open [http://localhost:8080](http://localhost:8080).

- **Demo Mode** is enabled automatically when no live holdings exist yet, letting you explore a 3-year synthetic portfolio immediately.
- Click **Sync & CSV** in the top-right corner to connect your Monarch Money account (including MFA/TOTP) or import historical share balances via CSV (`date,ticker,shares[,account_id,account_name,display_name,price]`).

## Local Development

### Backend (FastAPI + SQLite + APScheduler)

```bash
cd backend
uv venv .venv && uv pip install -r requirements.txt
.venv/bin/uvicorn app.main:app --reload --port 8000
```

### Frontend (React 18 + Vite)

```bash
cd frontend
npm install
npm run dev
```

Open [http://localhost:5173](http://localhost:5173) (Vite proxies `/api/*` to `http://127.0.0.1:8000`).

## Running Tests

```bash
cd backend
PYTHONPATH=. .venv/bin/pytest -v
```

## License

MIT — see [LICENSE](LICENSE).
