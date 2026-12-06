import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Database, FlaskConical, Moon, Settings2, Sun } from "lucide-react";
import {
  IS_STATIC_DEMO,
  fetchHealth,
  fetchPalettes,
  fetchTimeline,
  updateSpecies,
} from "./api/client";
import { AntFarmView } from "./components/AntFarmView";
import { FloatingHoldingsPanel } from "./components/FloatingHoldingsPanel";
import { FloatingShareChart, type TimeframeRange } from "./components/FloatingShareChart";
import { ForestFloor } from "./components/ForestFloor";
import { SettingsModal } from "./components/SettingsModal";
import { TimelineBar } from "./components/TimelineBar";
import type { ThemeMode } from "./engine/forestTiles";
import { computeChronologicalAnchors } from "./engine/voronoi";
import type {
  HoldingHistoryPoint,
  Palette,
  PalettesResponse,
  SpeciesConfig,
  TimelineResponse,
} from "./types/substrate";

const FALLBACK_PALETTE: Palette = {
  id: "solar-spore",
  name: "Solar Spore",
  primary: "#e88325",
  secondary: "#f7b334",
  accent: "#ffe07d",
  ground: "#281b10",
  glow: "#ffaa3b",
};

export const App: React.FC = () => {
  const [demoMode, setDemoMode] = useState<boolean>(true);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [timeline, setTimeline] = useState<TimelineResponse | null>(null);
  const [paletteCatalog, setPaletteCatalog] = useState<PalettesResponse | null>(null);
  const [currentIndex, setCurrentIndex] = useState<number>(0);
  const [isPlaying, setIsPlaying] = useState<boolean>(false);
  const [playbackSpeed, setPlaybackSpeed] = useState<1 | 2>(1);
  const [focusedTicker, setFocusedTicker] = useState<string | null>(null);
  const [focusedYear, setFocusedYear] = useState<string | null>(null);
  const [timeframe, setTimeframe] = useState<TimeframeRange>("ALL");
  const [settingsOpen, setSettingsOpen] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [theme, setTheme] = useState<ThemeMode>(() => {
    try {
      const saved =
        window.localStorage.getItem("fungible-theme") ??
        window.localStorage.getItem("substrate-theme");
      return saved === "night" ? "night" : "day";
    } catch {
      return "day";
    }
  });

  useEffect(() => {
    try {
      window.localStorage.setItem("fungible-theme", theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  // Initial bootstrap: check whether live data exists; default to Demo Mode when live DB is empty
  useEffect(() => {
    Promise.all([fetchHealth(), fetchPalettes()])
      .then(([health, pal]) => {
        setPaletteCatalog(pal);
        setDemoMode(!health.has_live_data);
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : "Failed to connect to backend");
      });
  }, []);

  const loadTimeline = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchTimeline(demoMode, accountId);
      setTimeline(data);
      setCurrentIndex((prev) => {
        if (data.dates.length === 0) return 0;
        // On fresh load or mode switch, default to the latest date
        return prev === 0 || prev >= data.dates.length ? data.dates.length - 1 : prev;
      });
      if (focusedTicker && !data.species[focusedTicker]) {
        setFocusedTicker(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load timeline");
    } finally {
      setLoading(false);
    }
  }, [demoMode, accountId, focusedTicker]);

  useEffect(() => {
    loadTimeline();
  }, [demoMode, accountId]);

  const allDates = timeline?.dates ?? [];

  const computeCutoffIso = (latestIso: string, tf: TimeframeRange): string | null => {
    if (tf === "ALL" || !latestIso) return null;
    const [y, m, d] = latestIso.split("-").map(Number);
    const yr = y || 2020;
    const mo = (m || 1) - 1;
    const day = d || 1;
    if (tf === "YTD") return `${yr}-01-01`;
    const dt = new Date(Date.UTC(yr, mo, day));
    if (tf === "1M") dt.setUTCMonth(dt.getUTCMonth() - 1);
    else if (tf === "3M") dt.setUTCMonth(dt.getUTCMonth() - 3);
    else if (tf === "6M") dt.setUTCMonth(dt.getUTCMonth() - 6);
    else if (tf === "1Y") dt.setUTCFullYear(dt.getUTCFullYear() - 1);
    return dt.toISOString().slice(0, 10);
  };

  // Scope active date indices by focusedYear (in Single-Year view) or by Monarch-style timeframe (1M/3M/6M/YTD/1Y/ALL)
  const scopedIndices = useMemo(() => {
    if (allDates.length === 0) return [];
    if (focusedTicker && focusedYear) {
      const indices: number[] = [];
      for (let i = 0; i < allDates.length; i++) {
        if (allDates[i].slice(0, 4) === focusedYear) indices.push(i);
      }
      return indices.length > 0 ? indices : allDates.map((_, i) => i);
    }
    const cutoff = computeCutoffIso(allDates[allDates.length - 1], timeframe);
    if (!cutoff) return allDates.map((_, i) => i);
    const indices: number[] = [];
    for (let i = 0; i < allDates.length; i++) {
      if (allDates[i] >= cutoff) indices.push(i);
    }
    if (indices.length < 2 && allDates.length >= 2) {
      return [allDates.length - 2, allDates.length - 1];
    }
    return indices.length > 0 ? indices : allDates.map((_, i) => i);
  }, [allDates, focusedTicker, focusedYear, timeframe]);

  const handleSelectTimeframe = (tf: TimeframeRange) => {
    setFocusedYear(null);
    setTimeframe(tf);
    setIsPlaying(false);
    if (allDates.length > 0) {
      const cutoff = computeCutoffIso(allDates[allDates.length - 1], tf);
      const firstIdx = cutoff ? allDates.findIndex((d) => d >= cutoff) : 0;
      const startIdx = firstIdx === -1 ? Math.max(0, allDates.length - 2) : firstIdx;
      setCurrentIndex((prev) => (prev < startIdx ? allDates.length - 1 : prev));
    }
  };

  const scopedDates = useMemo(
    () => scopedIndices.map((idx) => allDates[idx]),
    [scopedIndices, allDates]
  );

  // Map continuous global currentIndex into smooth scopedIndex [0 .. scopedIndices.length - 1]
  const scopedIndex = useMemo(() => {
    if (scopedIndices.length === 0) return 0;
    const first = scopedIndices[0];
    const last = scopedIndices[scopedIndices.length - 1];
    if (currentIndex <= first) return 0;
    if (currentIndex >= last) return scopedIndices.length - 1;
    // Binary/linear locate within contiguous scopedIndices
    const offset = currentIndex - first;
    if (offset >= 0 && offset <= scopedIndices.length - 1 && scopedIndices[Math.floor(offset)] === Math.floor(currentIndex)) {
      return offset;
    }
    for (let i = 0; i < scopedIndices.length - 1; i++) {
      if (currentIndex >= scopedIndices[i] && currentIndex <= scopedIndices[i + 1]) {
        const span = Math.max(1e-6, scopedIndices[i + 1] - scopedIndices[i]);
        return i + (currentIndex - scopedIndices[i]) / span;
      }
    }
    return scopedIndices.length - 1;
  }, [scopedIndices, currentIndex]);

  const currentIndexRef = useRef(currentIndex);
  currentIndexRef.current = currentIndex;

  // Smooth 60fps requestAnimationFrame playback loop (zero jitter, stops cleanly at end without looping!)
  useEffect(() => {
    if (!isPlaying || scopedIndices.length < 2) return;
    const firstGlobal = scopedIndices[0];
    const lastGlobal = scopedIndices[scopedIndices.length - 1];
    const steps = Math.max(1, scopedIndices.length - 1);
    const targetTotalMs = Math.max(2600, Math.min(11500, 2200 + steps * 48));
    const unitsPerMs = (lastGlobal - firstGlobal) / (targetTotalMs / playbackSpeed);

    let pos =
      currentIndexRef.current < firstGlobal || currentIndexRef.current >= lastGlobal - 1e-4
        ? firstGlobal
        : currentIndexRef.current;
    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - lastTime));
      lastTime = now;
      pos += dt * unitsPerMs;
      if (pos >= lastGlobal) {
        setCurrentIndex(lastGlobal);
        setIsPlaying(false);
        return;
      }
      setCurrentIndex(pos);
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [isPlaying, playbackSpeed, scopedIndices]);

  const palettesById = useMemo(() => {
    const map: Record<string, Palette> = {};
    for (const p of paletteCatalog?.palettes ?? []) {
      map[p.id] = p;
    }
    return map;
  }, [paletteCatalog]);

  const dates = allDates;
  const clampedIdx = dates.length > 0 ? Math.max(0, Math.min(dates.length - 1, currentIndex)) : 0;
  const floorIdx = Math.floor(clampedIdx);
  const ceilIdx = Math.min(Math.max(0, dates.length - 1), Math.ceil(clampedIdx));
  const interpFrac = clampedIdx - floorIdx;
  const currentDate = dates[Math.round(clampedIdx)] ?? "";

  // Continuously interpolated holdings between adjacent snapshots for silky 60fps mushroom & territory growth
  const holdingsAtDate = useMemo(() => {
    if (!timeline || dates.length === 0) return {} as Record<string, number>;
    const mapA = timeline.holdings_by_date[dates[floorIdx]] ?? {};
    if (floorIdx === ceilIdx || interpFrac < 1e-4) return mapA;
    const mapB = timeline.holdings_by_date[dates[ceilIdx]] ?? {};
    const out: Record<string, number> = {};
    const keys = new Set([...Object.keys(mapA), ...Object.keys(mapB)]);
    for (const k of keys) {
      const a = mapA[k] ?? 0;
      const b = mapB[k] ?? 0;
      out[k] = a + (b - a) * interpFrac;
    }
    return out;
  }, [timeline, dates, floorIdx, ceilIdx, interpFrac]);
  const speciesMap = timeline?.species ?? {};
  const latestOverallYear = dates.length > 0 ? dates[dates.length - 1].slice(0, 4) : null;
  const isYtdFocus = Boolean(focusedYear && latestOverallYear && focusedYear === latestOverallYear);

  // Peak historical sum of (Shares * reference_price) and its ^0.65 power so both Bubble Area
  // and Mushroom Count use Fixed Reference-Price Normalization (apples-to-apples across share prices,
  // scale-invariant across portfolio sizes, and still ONLY growing when you accumulate shares!)
  const { maxTotalPower, maxTotalNormalized } = useMemo(() => {
    if (!timeline) return { maxTotalPower: 1, maxTotalNormalized: 1 };
    let peakPow = 1;
    let peakNorm = 1;
    for (const d of timeline.dates) {
      const map = timeline.holdings_by_date[d] ?? {};
      let sumPow = 0;
      let sumNorm = 0;
      for (const [ticker, shares] of Object.entries(map)) {
        if (shares > 0) {
          const refPrice = timeline.species[ticker]?.reference_price ?? 1;
          const norm = shares * Math.max(0.0001, refPrice);
          sumNorm += norm;
          sumPow += Math.pow(norm, 0.65);
        }
      }
      if (sumPow > peakPow) peakPow = sumPow;
      if (sumNorm > peakNorm) peakNorm = sumNorm;
    }
    return { maxTotalPower: peakPow, maxTotalNormalized: peakNorm };
  }, [timeline]);

  // Compute live Center-of-Mass 3-way Voronoi vertex birth anchors for holdings added over time
  const birthAnchors = useMemo(() => {
    if (!timeline) return {};
    return computeChronologicalAnchors(
      timeline.dates,
      timeline.holdings_by_date,
      timeline.species,
      maxTotalPower
    );
  }, [timeline, maxTotalPower]);

  // Build per-ticker share history + deltas starting at each ticker's first actual purchase date
  const historiesByTicker = useMemo(() => {
    const out: Record<string, HoldingHistoryPoint[]> = {};
    if (!timeline) return out;
    const tickers = Object.keys(timeline.species);
    for (const t of tickers) {
      const pts: HoldingHistoryPoint[] = [];
      let prev: number | null = null;
      for (const d of timeline.dates) {
        const dayMap = timeline.holdings_by_date[d];
        if (!dayMap || !(t in dayMap)) {
          // Skip dates before this holding ever existed
          if (prev === null) continue;
        }
        const s = dayMap?.[t] ?? 0;
        pts.push({
          date: d,
          shares: s,
          // Initial purchase counts as its own positive share increase event
          delta: prev !== null ? Number((s - prev).toFixed(6)) : Number(s.toFixed(6)),
        });
        prev = s;
      }
      out[t] = pts;
    }
    return out;
  }, [timeline]);

  // Synchronized precision sparkline series (scoped to focusedYear when zoomed into a single year)
  const sparklineSeries = useMemo(() => {
    if (!timeline) return [];
    if (focusedTicker) {
      return scopedIndices.map((idx) => {
        const d = timeline.dates[idx];
        return timeline.holdings_by_date[d]?.[focusedTicker] ?? 0;
      });
    }
    return scopedIndices.map((idx) => {
      const d = timeline.dates[idx];
      const map = timeline.holdings_by_date[d] ?? {};
      return Object.values(map).reduce((sum, v) => sum + v, 0);
    });
  }, [timeline, focusedTicker, scopedIndices]);

  const activeShares = useMemo(() => {
    if (focusedTicker) return holdingsAtDate[focusedTicker] ?? 0;
    return Object.values(holdingsAtDate).reduce((sum, v) => sum + v, 0);
  }, [focusedTicker, holdingsAtDate]);

  const activeAccent = useMemo(() => {
    if (focusedTicker && speciesMap[focusedTicker]) {
      return palettesById[speciesMap[focusedTicker].palette_id]?.glow ?? FALLBACK_PALETTE.glow;
    }
    return "#38e8ff";
  }, [focusedTicker, speciesMap, palettesById]);

  const handleUpdateSpecies = async (
    ticker: string,
    updates: Partial<Pick<SpeciesConfig, "morphology" | "palette_id" | "pattern" | "is_pinned">>
  ) => {
    const res = await updateSpecies(ticker, demoMode, updates);
    setTimeline((prev) => {
      if (!prev) return prev;
      return {
        ...prev,
        species: {
          ...prev.species,
          [ticker]: res.species,
        },
      };
    });
  };

  const handleTogglePlay = () => {
    if (scopedIndices.length < 2) return;
    if (!isPlaying && scopedIndex >= scopedIndices.length - 1.001) {
      setCurrentIndex(scopedIndices[0]);
    }
    setIsPlaying((p) => !p);
  };

  const mapScopedToGlobal = (sIdx: number): number => {
    if (scopedIndices.length === 0) return 0;
    const clamped = Math.max(0, Math.min(scopedIndices.length - 1, sIdx));
    const lo = Math.floor(clamped);
    const hi = Math.min(scopedIndices.length - 1, Math.ceil(clamped));
    const f = clamped - lo;
    return scopedIndices[lo] + (scopedIndices[hi] - scopedIndices[lo]) * f;
  };

  const handleSelectYear = (year: string | null) => {
    setFocusedYear(year);
    if (year) {
      const firstIdx = allDates.findIndex((d) => d.slice(0, 4) === year);
      if (firstIdx !== -1) {
        setCurrentIndex(firstIdx);
        setIsPlaying(true); // Automatically play growth across the selected year!
      }
    } else {
      setIsPlaying(false);
      if (allDates.length > 0) {
        setCurrentIndex(allDates.length - 1);
      }
    }
  };

  return (
    <div className="app-shell" data-theme={theme}>
      <header className="top-nav">
        <div className="brand">
          <img
            src={`${import.meta.env.BASE_URL}logo.png`}
            alt="Fungible"
            className="brand-logo"
            width={38}
            height={38}
          />
          <span className="brand-title">Fungible</span>
        </div>

        <div className="nav-controls">
          {timeline && timeline.accounts.length > 0 && (
            <label className="account-filter">
              <span className="sr-only">Filter by account</span>
              <select
                className="select-pill"
                value={accountId ?? ""}
                onChange={(e) => setAccountId(e.target.value || null)}
              >
                <option value="">All Accounts ({timeline.accounts.length})</option>
                {timeline.accounts.map((acc) => (
                  <option key={acc.account_id} value={acc.account_id}>
                    {acc.account_name}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="theme-toggle" role="group" aria-label="Lighting theme">
            <button
              type="button"
              className={`theme-toggle__btn ${theme === "day" ? "theme-toggle__btn--active" : ""}`}
              onClick={() => setTheme("day")}
              title="Day Mode — Warm Twilight PNW Woodland"
            >
              <Sun size={13} />
              <span>Day</span>
            </button>
            <button
              type="button"
              className={`theme-toggle__btn ${theme === "night" ? "theme-toggle__btn--active" : ""}`}
              onClick={() => setTheme("night")}
              title="Night Mode — Bioluminescent Deep-Forest"
            >
              <Moon size={13} />
              <span>Night</span>
            </button>
          </div>

          <button
            type="button"
            className={`mode-pill ${demoMode ? "mode-pill--demo" : "mode-pill--live"}`}
            disabled={IS_STATIC_DEMO}
            onClick={() => {
              if (IS_STATIC_DEMO) return;
              setIsPlaying(false);
              setAccountId(null);
              setFocusedTicker(null);
              setFocusedYear(null);
              setCurrentIndex(0);
              setDemoMode((d) => !d);
            }}
            title={
              IS_STATIC_DEMO
                ? "Hosted static demo — self-host with Docker for Live Data"
                : "Switch between synthetic 3-year Demo portfolio and Live SQLite data"
            }
          >
            {demoMode ? <FlaskConical size={14} /> : <Database size={14} />}
            <span>{IS_STATIC_DEMO ? "Live Demo" : demoMode ? "Demo Mode" : "Live Data"}</span>
          </button>

          <button
            type="button"
            className="btn-ghost"
            onClick={() => setSettingsOpen(true)}
          >
            <Settings2 size={15} />
            <span>Sync & CSV</span>
          </button>
        </div>
      </header>

      <main className="viewport-stage">
        {error && <div className="empty-state empty-state--error">{error}</div>}

        {!error && !loading && dates.length === 0 && (
          <div className="empty-state">
            <h2>No live holdings snapshots yet</h2>
            <p>
              Connect Monarch Money or import a CSV in <strong>Sync &amp; CSV</strong>, or switch to{" "}
              <strong>Demo Mode</strong> to explore the living mycelial ecosystem right away.
            </p>
            <div className="empty-actions">
              <button type="button" className="btn-primary" onClick={() => setSettingsOpen(true)}>
                Open Sync &amp; CSV
              </button>
              <button type="button" className="btn-ghost" onClick={() => setDemoMode(true)}>
                Explore Demo Mode
              </button>
            </div>
          </div>
        )}

        {!error && dates.length > 0 && (
          <>
            <ForestFloor
              holdings={holdingsAtDate}
              maxTotalPower={maxTotalPower}
              maxTotalNormalized={maxTotalNormalized}
              birthAnchors={birthAnchors}
              speciesMap={speciesMap}
              palettesById={palettesById}
              defaultPalette={FALLBACK_PALETTE}
              onSelectTicker={(t) => setFocusedTicker(t)}
              isFocusedMode={focusedTicker !== null}
              theme={theme}
            />

            {focusedTicker && speciesMap[focusedTicker] && (
              <AntFarmView
                ticker={focusedTicker}
                species={speciesMap[focusedTicker]}
                allSpecies={speciesMap}
                holdingsAtDate={holdingsAtDate}
                maxTotalNormalized={maxTotalNormalized}
                history={historiesByTicker[focusedTicker] ?? []}
                neighborHistories={historiesByTicker}
                currentDate={currentDate}
                focusedYear={focusedYear}
                isYtd={isYtdFocus}
                timeframe={timeframe}
                onSelectTimeframe={handleSelectTimeframe}
                scopedDates={scopedDates}
                scopedIndex={scopedIndex}
                seriesValues={sparklineSeries}
                onChangeScopedIndex={(sIdx) => {
                  setIsPlaying(false);
                  setCurrentIndex(mapScopedToGlobal(sIdx));
                }}
                onSelectYear={handleSelectYear}
                palettesById={palettesById}
                defaultPalette={FALLBACK_PALETTE}
                paletteCatalog={paletteCatalog}
                onBack={() => {
                  setFocusedYear(null);
                  setFocusedTicker(null);
                }}
                onSelectNeighbor={(t) => {
                  setFocusedYear(null);
                  setFocusedTicker(t);
                }}
                onUpdateSpecies={(updates) => handleUpdateSpecies(focusedTicker, updates)}
                theme={theme}
              />
            )}

            {/* Floating corner panels on Forest Floor (AntFarmView docks the chart on its left half!) */}
            {!focusedTicker && (
              <>
                <FloatingHoldingsPanel
                  holdings={holdingsAtDate}
                  speciesMap={speciesMap}
                  palettesById={palettesById}
                  defaultPalette={FALLBACK_PALETTE}
                  onSelectTicker={(ticker) => {
                    setFocusedYear(null);
                    setFocusedTicker(ticker);
                  }}
                />
                <FloatingShareChart
                  dates={scopedDates}
                  currentIndex={scopedIndex}
                  onChangeIndex={(sIdx) => {
                    setIsPlaying(false);
                    setCurrentIndex(mapScopedToGlobal(sIdx));
                  }}
                  focusedTicker={focusedTicker}
                  focusedYear={focusedYear}
                  isYtd={isYtdFocus}
                  timeframe={timeframe}
                  onSelectTimeframe={handleSelectTimeframe}
                  activeShares={activeShares}
                  seriesValues={sparklineSeries}
                  accentColor={activeAccent}
                />
              </>
            )}
          </>
        )}
      </main>

      {dates.length > 0 && (
        <TimelineBar
          dates={scopedDates}
          currentIndex={scopedIndex}
          isPlaying={isPlaying}
          playbackSpeed={playbackSpeed}
          onToggleSpeed={() => setPlaybackSpeed((s) => (s === 1 ? 2 : 1))}
          onTogglePlay={handleTogglePlay}
          onChangeIndex={(sIdx) => {
            setIsPlaying(false);
            setCurrentIndex(mapScopedToGlobal(sIdx));
          }}
          focusedTicker={focusedTicker}
          activeShares={activeShares}
          accentColor={activeAccent}
        />
      )}

      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        onDataUpdated={() => {
          setDemoMode(false);
          loadTimeline();
        }}
      />
    </div>
  );
};
