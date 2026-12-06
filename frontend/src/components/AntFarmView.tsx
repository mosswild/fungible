import React, { useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, PanelLeftClose, PanelLeftOpen, SlidersHorizontal, ZoomIn, ZoomOut } from "lucide-react";
import {
  drawSoilCutawayStrata,
  subscribeForestTilesLoaded,
  type ThemeMode,
} from "../engine/forestTiles";
import {
  BRANCHING_STYLE_OPTIONS,
  buildFullMyceliumNetwork,
  drawMyceliumToCanvas,
  hitTestPurchaseBranch,
  type BranchingStyle,
  type PurchaseNode,
  type YearGranularity,
} from "../engine/mycelium";

// Normalized mossy crest ridge (y in 0..1 of turf overlay height) extracted from turf_day.png
const TURF_RIDGE_Y = [
  0.482, 0.474, 0.477, 0.491, 0.506, 0.502, 0.476, 0.483, 0.524, 0.535, 0.522, 0.518,
  0.517, 0.515, 0.515, 0.512, 0.508, 0.514, 0.528, 0.533, 0.527, 0.517, 0.504, 0.484,
  0.458, 0.436, 0.396, 0.345, 0.335, 0.334, 0.316, 0.301, 0.292, 0.278, 0.249, 0.221,
  0.202, 0.186, 0.178, 0.162, 0.141, 0.123, 0.100, 0.098, 0.121, 0.123, 0.110, 0.101,
];
import {
  computeContinuousMushroomCount,
  hashString,
  mulberry32,
} from "../engine/poisson";
import { getMushroomSprite, subscribeSpritesLoaded } from "../engine/sprites";

// Multiplier on Fixed Reference-Price Normalization for the 2.5D knoll (1.0 = exact Forest Floor match;
// lower e.g. 0.5–0.75 to scale down mushroom density along the 2.5D horizon).
const KNOLL_NORMALIZATION_SCALE = 1.0;
import type {
  HoldingHistoryPoint,
  Palette,
  PalettesResponse,
  SpeciesConfig,
} from "../types/substrate";
import { FloatingShareChart, type TimeframeRange } from "./FloatingShareChart";
import { SpeciesCustomizer } from "./SpeciesCustomizer";

interface AntFarmViewProps {
  ticker: string;
  species: SpeciesConfig;
  allSpecies: Record<string, SpeciesConfig>;
  holdingsAtDate: Record<string, number>;
  maxTotalNormalized: number;
  /** Optional multiplier to scale down (or up) 2.5D mushroom normalization relative to Forest Floor (default 1.0) */
  normalizationScale?: number;
  history: HoldingHistoryPoint[];
  neighborHistories: Record<string, HoldingHistoryPoint[]>;
  currentDate: string;
  focusedYear: string | null;
  isYtd: boolean;
  timeframe: TimeframeRange;
  onSelectTimeframe: (tf: TimeframeRange) => void;
  scopedDates: string[];
  scopedIndex: number;
  seriesValues: number[];
  onChangeScopedIndex: (idx: number) => void;
  onSelectYear: (year: string | null) => void;
  palettesById: Record<string, Palette>;
  defaultPalette: Palette;
  paletteCatalog: PalettesResponse | null;
  onBack: () => void;
  onSelectNeighbor: (ticker: string) => void;
  onUpdateSpecies: (
    updates: Partial<Pick<SpeciesConfig, "morphology" | "palette_id" | "pattern" | "is_pinned">>
  ) => Promise<void>;
  theme: ThemeMode;
}

export const AntFarmView: React.FC<AntFarmViewProps> = ({
  ticker,
  species,
  allSpecies,
  holdingsAtDate,
  maxTotalNormalized,
  normalizationScale = KNOLL_NORMALIZATION_SCALE,
  history,
  currentDate,
  focusedYear,
  isYtd,
  timeframe,
  onSelectTimeframe,
  scopedDates,
  scopedIndex,
  seriesValues,
  onChangeScopedIndex,
  onSelectYear,
  palettesById,
  defaultPalette,
  paletteCatalog,
  onBack,
  onSelectNeighbor,
  onUpdateSpecies,
  theme,
}) => {
  const myceliumPaneRef = useRef<HTMLDivElement | null>(null);
  const soilScrollRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const particleCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const emittersRef = useRef<{ x: number; y: number; capR: number }[]>([]);
  const sporePuffQueueRef = useRef<number>(0);
  const prevSharesTrackerRef = useRef<{ ticker: string; shares: number }>({ ticker, shares: 0 });
  const [size, setSize] = useState({ width: 780, height: 680 });
  const [customizerOpen, setCustomizerOpen] = useState(false);
  const [leftPaneCollapsed, setLeftPaneCollapsed] = useState(false);
  const [yearGranularity, setYearGranularity] = useState<YearGranularity>("quarters");
  const [branchingStyle, setBranchingStyle] = useState<BranchingStyle>(() => {
    try {
      const saved =
        window.localStorage.getItem("fungible-branching-style") ??
        window.localStorage.getItem("substrate-branching-style");
      if (saved === "hierarchy" || saved === "organic" || saved === "strata" || saved === "spine") {
        return saved;
      }
    } catch {
      // ignore storage errors
    }
    return "hierarchy";
  });
  const handleSelectBranchingStyle = (next: BranchingStyle) => {
    setBranchingStyle(next);
    setHoveredNode(null);
    try {
      window.localStorage.setItem("fungible-branching-style", next);
    } catch {
      // ignore storage errors
    }
  };
  const [spriteVersion, setSpriteVersion] = useState(0);
  const [backdropVersion, setBackdropVersion] = useState(0);
  const [hoveredNode, setHoveredNode] = useState<PurchaseNode | null>(null);
  const totalYearsCount = useMemo(() => {
    if (history.length === 0) return 1;
    const firstYr = Number(history[0].date.slice(0, 4)) || 2020;
    const lastYr = Number(history[history.length - 1].date.slice(0, 4)) || firstYr;
    return Math.max(1, lastYr - firstYr + 1);
  }, [history]);
  const [visibleYears, setVisibleYears] = useState<number>(() => Math.min(5, totalYearsCount));
  const [soilScrollTop, setSoilScrollTop] = useState<number>(0);

  // Reset zoom to default 5-year window & scroll to top when switching holdings, year, or granularity
  useEffect(() => {
    setVisibleYears(Math.min(5, totalYearsCount));
    setSoilScrollTop(0);
    if (soilScrollRef.current) soilScrollRef.current.scrollTop = 0;
  }, [ticker, totalYearsCount, focusedYear, yearGranularity]);
  const backdropsRef = useRef<{
    day: HTMLImageElement | null;
    night: HTMLImageElement | null;
    turfDay: HTMLImageElement | null;
    turfNight: HTMLImageElement | null;
  }>({
    day: null,
    night: null,
    turfDay: null,
    turfNight: null,
  });
  const turfSilhouetteCacheRef = useRef<{
    key: string;
    canvas: HTMLCanvasElement;
  } | null>(null);

  useEffect(() => subscribeSpritesLoaded(() => setSpriteVersion((v) => v + 1)), []);
  useEffect(() => subscribeForestTilesLoaded(() => setBackdropVersion((v) => v + 1)), []);

  // Preload Day & Night 2.5D evergreen forest backdrops + foreground mossy woodland knoll overlays
  useEffect(() => {
    const loadImg = (
      key: "day" | "night" | "turfDay" | "turfNight",
      src: string
    ) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        backdropsRef.current[key] = img;
        setBackdropVersion((v) => v + 1);
      };
      img.src = src;
    };
    const base = import.meta.env.BASE_URL;
    loadImg("day", `${base}backdrops/day.png`);
    loadImg("night", `${base}backdrops/night.png`);
    loadImg("turfDay", `${base}backdrops/turf_day.png`);
    loadImg("turfNight", `${base}backdrops/turf_night.png`);
  }, []);

  const palette = palettesById[species.palette_id] ?? defaultPalette;
  const currentShares = holdingsAtDate[ticker] ?? 0;

  // Trigger a subtle spore puff from the mushrooms whenever a new purchase lands
  useEffect(() => {
    const prev = prevSharesTrackerRef.current;
    if (prev.ticker === ticker && currentShares > prev.shares + 0.001) {
      sporePuffQueueRef.current = Math.min(3, sporePuffQueueRef.current + 1);
    }
    prevSharesTrackerRef.current = { ticker, shares: currentShares };
  }, [ticker, currentShares]);

  // Pick up to 4 nearest active neighbors on the Forest Floor to render dimmed & clickable in background
  const neighbors = useMemo(() => {
    return Object.values(allSpecies)
      .filter((s) => s.ticker !== ticker && (holdingsAtDate[s.ticker] ?? 0) > 0.0001)
      .map((s) => ({
        species: s,
        shares: holdingsAtDate[s.ticker] ?? 0,
        dist: Math.hypot(s.seed_x - species.seed_x, s.seed_y - species.seed_y),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 4);
  }, [allSpecies, holdingsAtDate, species.seed_x, species.seed_y, ticker]);

  useEffect(() => {
    const el = myceliumPaneRef.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect && rect.width > 0 && rect.height > 0) {
        setSize({ width: Math.floor(rect.width), height: Math.floor(rect.height) });
      }
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  // Escape steps back cleanly: Customizer -> Single Year -> Forest Floor
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        if (customizerOpen) setCustomizerOpen(false);
        else if (focusedYear) onSelectYear(null);
        else onBack();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [customizerOpen, focusedYear, onSelectYear, onBack]);

  // Split-screen right pane geometry: taller ~32% evergreen forest horizon above,
  // right-growing mycelium cutaway below with taproot anchored on left edge.
  const layout = useMemo(() => {
    const horizonY = Math.max(204, Math.round(size.height * 0.32));
    const surfaceTopY = Math.max(62, horizonY - 68);
    const coreLeft = 74; // Clean left gutter for year / quarter / month labels
    const coreRight = size.width - 20;
    const coreWidth = Math.max(260, coreRight - coreLeft);
    const soilTopY = horizonY + 2;
    const soilBottomY = size.height - 16;
    const soilHeight = Math.max(160, soilBottomY - soilTopY);
    const taprootLocalX = 28; // Taproot anchored on left side of the soil cutaway
    const rootAnchorsLocal = [taprootLocalX];
    return {
      surfaceTopY,
      horizonY,
      coreLeft,
      coreRight,
      coreWidth,
      soilTopY,
      soilBottomY,
      soilHeight,
      taprootLocalX,
      rootAnchorsLocal,
    };
  }, [size.width, size.height]);

  const effectiveVisibleYears = focusedYear
    ? 1
    : Math.max(Math.min(2, totalYearsCount), Math.min(totalYearsCount, visibleYears));

  // Total scrollable content height of the subterranean cutaway:
  // - All-Years view: defaults to 5 years filling the viewport; zooming out shrinks year height until all years fit.
  // - Single-Year Months view: shows 4 months at a time (3x height) with a vertical scrollbar.
  const soilContentHeight = useMemo(() => {
    if (focusedYear) {
      return yearGranularity === "months" ? Math.round(layout.soilHeight * 3) : layout.soilHeight;
    }
    if (totalYearsCount <= effectiveVisibleYears) {
      return layout.soilHeight;
    }
    return Math.round(layout.soilHeight * (totalYearsCount / effectiveVisibleYears));
  }, [focusedYear, yearGranularity, totalYearsCount, effectiveVisibleYears, layout.soilHeight]);

  // Keep scrollTop clamped when zooming out or resizing the viewport
  useEffect(() => {
    const maxScroll = Math.max(0, soilContentHeight - layout.soilHeight);
    if (soilScrollTop > maxScroll) {
      setSoilScrollTop(maxScroll);
      if (soilScrollRef.current) soilScrollRef.current.scrollTop = maxScroll;
    }
  }, [soilContentHeight, layout.soilHeight, soilScrollTop]);

  const primaryNetwork = useMemo(
    () =>
      buildFullMyceliumNetwork(
        ticker,
        history,
        layout.coreWidth,
        soilContentHeight,
        layout.rootAnchorsLocal,
        focusedYear,
        yearGranularity,
        branchingStyle
      ),
    [
      ticker,
      history,
      layout.coreWidth,
      soilContentHeight,
      layout.rootAnchorsLocal,
      focusedYear,
      yearGranularity,
      branchingStyle,
    ]
  );

  // Auto-scroll the cutaway during timeline playback/scrubbing so the growing taproot tip stays in view
  useEffect(() => {
    if (soilContentHeight <= layout.soilHeight) return;
    const scrollEl = soilScrollRef.current;
    if (!scrollEl || primaryNetwork.yearBands.length === 0) return;

    const [y, m, d] = currentDate.split("-").map(Number);
    const yrNum = y || Number(currentDate.slice(0, 4)) || 2020;
    const startMs = Date.UTC(yrNum, 0, 1);
    const endMs = Date.UTC(yrNum + 1, 0, 1);
    const curMs = Date.UTC(yrNum, (m || 1) - 1, d || 1);
    const yrFrac = Math.max(0, Math.min(1, (curMs - startMs) / (endMs - startMs)));

    let tipY: number;
    if (focusedYear) {
      const firstBand = primaryNetwork.yearBands[0];
      const lastBand = primaryNetwork.yearBands[primaryNetwork.yearBands.length - 1];
      tipY = firstBand.yStart + yrFrac * (lastBand.yEnd - firstBand.yStart);
    } else {
      const curYr = currentDate.slice(0, 4);
      const band = primaryNetwork.yearBands.find((b) => b.id === curYr);
      if (!band) return;
      tipY = band.yStart + yrFrac * (band.yEnd - band.yStart);
    }

    const viewH = layout.soilHeight;
    const maxScroll = Math.max(0, soilContentHeight - viewH);
    const bottomLead = Math.min(96, viewH * 0.22);
    const topLead = Math.min(56, viewH * 0.14);
    const curScroll = scrollEl.scrollTop;

    let nextScroll = curScroll;
    if (tipY > curScroll + viewH - bottomLead) {
      nextScroll = Math.min(maxScroll, tipY - (viewH - bottomLead));
    } else if (tipY < curScroll + topLead) {
      nextScroll = Math.max(0, tipY - topLead);
    }

    if (Math.abs(nextScroll - curScroll) > 0.5) {
      scrollEl.scrollTop = nextScroll;
      setSoilScrollTop(nextScroll);
    }
  }, [currentDate, focusedYear, soilContentHeight, layout.soilHeight, primaryNetwork.yearBands]);

  // Allocate Retina backing buffer ONLY when viewport size changes (never on timeline ticks!)
  useEffect(() => {
    const dpr = window.devicePixelRatio || 1;
    const canvas = canvasRef.current;
    if (canvas) {
      canvas.width = size.width * dpr;
      canvas.height = size.height * dpr;
    }
    const pCanvas = particleCanvasRef.current;
    if (pCanvas) {
      pCanvas.width = size.width * dpr;
      pCanvas.height = size.height * dpr;
    }
  }, [size.width, size.height]);

  // Refs for continuous zero-reset spore & firefly animation
  const sizeRef = useRef(size);
  const layoutRef = useRef(layout);
  const paletteRef = useRef(palette);
  const themeRef = useRef(theme);
  sizeRef.current = size;
  layoutRef.current = layout;
  paletteRef.current = palette;
  themeRef.current = theme;

  // Live animated spores (fine, primary-colored, rising from mushrooms & dissolving into air)
  // + Night Mode fireflies (larger, wandering freely in & out of the view above the horizon)
  useEffect(() => {
    const pCanvas = particleCanvasRef.current;
    if (!pCanvas) return;
    const ctx = pCanvas.getContext("2d");
    if (!ctx) return;

    interface Spore {
      x: number;
      y: number;
      vy: number;
      swayAmp: number;
      swayFreq: number;
      phase: number;
      age: number;
      maxAge: number;
      radius: number;
      useAccent: boolean;
    }

    interface Firefly {
      x: number;
      y: number;
      vx: number;
      vy: number;
      turnPhase: number;
      turnFreq: number;
      pulsePhase: number;
      pulseFreq: number;
      size: number;
      warm: boolean;
    }

    const spawnSpore = (initialSpread: boolean): Spore => {
      const emitters = emittersRef.current;
      const curLayout = layoutRef.current;
      const em =
        emitters.length > 0
          ? emitters[Math.floor(Math.random() * emitters.length)]
          : {
              x: curLayout.coreLeft + curLayout.coreWidth * 0.5,
              y: curLayout.horizonY - 24,
              capR: 20,
            };
      const maxAge = 2.6 + Math.random() * 2.8;
      const age = initialSpread ? Math.random() * maxAge : 0;
      const vy = -(11 + Math.random() * 16);
      return {
        x: em.x + (Math.random() - 0.5) * em.capR * 1.4,
        y: em.y - em.capR * (0.25 + Math.random() * 0.65) + vy * age,
        vy,
        swayAmp: 6 + Math.random() * 14,
        swayFreq: 0.9 + Math.random() * 1.4,
        phase: Math.random() * Math.PI * 2,
        age,
        maxAge,
        // Fine, delicate spore size (much smaller than fireflies)
        radius: 0.75 + Math.random() * 0.9,
        useAccent: Math.random() < 0.28,
      };
    };

    const spawnFirefly = (fromEdge: boolean): Firefly => {
      const w = sizeRef.current.width;
      const airH = Math.max(120, layoutRef.current.horizonY + 10);
      let x: number;
      let y: number;
      let vx: number;
      let vy: number;

      if (fromEdge) {
        const side = Math.floor(Math.random() * 3); // 0=left, 1=right, 2=top
        if (side === 0) {
          x = -24;
          y = 14 + Math.random() * (airH - 24);
          vx = 18 + Math.random() * 24;
          vy = (Math.random() - 0.5) * 14;
        } else if (side === 1) {
          x = w + 24;
          y = 14 + Math.random() * (airH - 24);
          vx = -(18 + Math.random() * 24);
          vy = (Math.random() - 0.5) * 14;
        } else {
          x = Math.random() * w;
          y = -18;
          vx = (Math.random() - 0.5) * 28;
          vy = 10 + Math.random() * 14;
        }
      } else {
        x = Math.random() * (w + 80) - 40;
        y = Math.random() * airH;
        const ang = Math.random() * Math.PI * 2;
        const spd = 16 + Math.random() * 22;
        vx = Math.cos(ang) * spd;
        vy = Math.sin(ang) * spd * 0.55;
      }

      return {
        x,
        y,
        vx,
        vy,
        turnPhase: Math.random() * Math.PI * 2,
        turnFreq: 0.55 + Math.random() * 0.9,
        pulsePhase: Math.random() * Math.PI * 2,
        pulseFreq: 1.1 + Math.random() * 1.4,
        size: 2.0 + Math.random() * 1.0,
        warm: Math.random() < 0.72,
      };
    };

    interface DustMote {
      x: number;
      y: number;
      vx: number;
      vy: number;
      phase: number;
      twinkleFreq: number;
      radius: number;
    }

    const spawnMote = (): DustMote => {
      const cl = layoutRef.current;
      return {
        x: cl.coreLeft + cl.coreWidth * (0.18 + Math.random() * 0.64),
        y: 14 + Math.random() * Math.max(80, cl.horizonY - 36),
        vx: (Math.random() - 0.5) * 6,
        vy: -2 + Math.random() * 5.5,
        phase: Math.random() * Math.PI * 2,
        twinkleFreq: 0.7 + Math.random() * 1.1,
        radius: 0.8 + Math.random() * 1.1,
      };
    };

    interface PuffSpore {
      x: number;
      y: number;
      vx: number;
      vy: number;
      age: number;
      maxAge: number;
      radius: number;
      useAccent: boolean;
    }

    const SPORE_COUNT = 46;
    const FIREFLY_COUNT = 12;
    const MOTE_COUNT = 20;
    const spores: Spore[] = Array.from({ length: SPORE_COUNT }, () => spawnSpore(true));
    const puffSpores: PuffSpore[] = [];
    const fireflies: Firefly[] = Array.from({ length: FIREFLY_COUNT }, () => spawnFirefly(false));
    const dustMotes: DustMote[] = Array.from({ length: MOTE_COUNT }, () => spawnMote());

    // 5 organic diagonal sunbeam shafts for Day Mode (clearly visible drifting & breathing shafts)
    const sunbeams = [
      { u0: 0.34, width: 0.095, driftAmp: 24, driftFreq: 0.34, pulseFreq: 0.62, phase: 0.4, peak: 0.26 },
      { u0: 0.46, width: 0.130, driftAmp: 30, driftFreq: 0.26, pulseFreq: 0.50, phase: 1.8, peak: 0.34 },
      { u0: 0.58, width: 0.105, driftAmp: 26, driftFreq: 0.38, pulseFreq: 0.72, phase: 3.1, peak: 0.30 },
      { u0: 0.70, width: 0.088, driftAmp: 22, driftFreq: 0.30, pulseFreq: 0.56, phase: 4.5, peak: 0.22 },
      { u0: 0.24, width: 0.075, driftAmp: 18, driftFreq: 0.40, pulseFreq: 0.68, phase: 5.4, peak: 0.18 },
    ];

    let rafId = 0;
    let lastTime = performance.now();

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - lastTime) * 0.001);
      lastTime = now;
      const t = now * 0.001;

      const dpr = window.devicePixelRatio || 1;
      const curSize = sizeRef.current;
      const curLayout = layoutRef.current;
      const curPal = paletteRef.current;
      const isNight = themeRef.current === "night";
      const emitters = emittersRef.current;

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, curSize.width, curSize.height);

      // 0. Dynamic 2.5D Atmospheric Lighting clipped cleanly to the forest viewport
      const boxH = Math.max(40, curLayout.horizonY - 8);
      ctx.save();
      ctx.beginPath();
      ctx.roundRect(curLayout.coreLeft, 8, curLayout.coreWidth, boxH, [10, 10, 0, 0]);
      ctx.clip();

      if (!isNight) {
        // DAY MODE: Clearly visible drifting, breathing diagonal golden streaming sunbeams
        ctx.globalCompositeOperation = "lighter";
        const slant = boxH * 0.52;
        for (const beam of sunbeams) {
          const drift = Math.sin(t * beam.driftFreq + beam.phase) * beam.driftAmp;
          const breath = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(t * beam.pulseFreq + beam.phase));
          const alpha = beam.peak * breath;
          const topX = curLayout.coreLeft + curLayout.coreWidth * beam.u0 + drift;
          const halfW = curLayout.coreWidth * beam.width * 0.5;
          const botX = topX - slant;

          // Linear fade along the shaft length + soft feathered edges
          const beamGrad = ctx.createLinearGradient(topX, 8, botX, curLayout.horizonY);
          beamGrad.addColorStop(0, `rgba(255, 246, 198, ${(alpha * 1.15).toFixed(3)})`);
          beamGrad.addColorStop(0.55, `rgba(255, 232, 152, ${(alpha * 0.68).toFixed(3)})`);
          beamGrad.addColorStop(1, `rgba(255, 218, 120, ${(alpha * 0.10).toFixed(3)})`);

          // Soft 2-pass feathered shaft (wide outer glow + brighter core)
          ctx.fillStyle = beamGrad;
          ctx.globalAlpha = 0.45;
          ctx.beginPath();
          ctx.moveTo(topX - halfW * 1.45, 8);
          ctx.lineTo(topX + halfW * 1.45, 8);
          ctx.lineTo(botX + halfW * 1.85, curLayout.horizonY);
          ctx.lineTo(botX - halfW * 1.85, curLayout.horizonY);
          ctx.closePath();
          ctx.fill();

          ctx.globalAlpha = 0.85;
          ctx.beginPath();
          ctx.moveTo(topX - halfW * 0.62, 8);
          ctx.lineTo(topX + halfW * 0.62, 8);
          ctx.lineTo(botX + halfW * 0.92, curLayout.horizonY);
          ctx.lineTo(botX - halfW * 0.92, curLayout.horizonY);
          ctx.closePath();
          ctx.fill();
        }
        ctx.globalAlpha = 1;

        // Sunlit golden pollen / dust motes sparkling in the clearing
        ctx.globalCompositeOperation = "source-over";
        for (let i = 0; i < dustMotes.length; i++) {
          const m = dustMotes[i];
          m.x += (m.vx + Math.sin(t * 0.8 + m.phase) * 5.5) * dt;
          m.y += m.vy * dt;
          if (
            m.x < curLayout.coreLeft + 10 ||
            m.x > curLayout.coreRight - 10 ||
            m.y < 10 ||
            m.y > curLayout.horizonY - 12
          ) {
            dustMotes[i] = spawnMote();
            continue;
          }
          const twinkle = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * (m.twinkleFreq * 1.4) + m.phase));
          const centerProx = Math.max(
            0,
            1 - Math.abs((m.x - (curLayout.coreLeft + curLayout.coreWidth * 0.5)) / (curLayout.coreWidth * 0.46))
          );
          const mAlpha = twinkle * (0.28 + 0.58 * centerProx);
          if (mAlpha < 0.04) continue;
          ctx.fillStyle = `rgba(255, 246, 195, ${(mAlpha * 0.35).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.radius * 2.4, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = `rgba(255, 250, 215, ${mAlpha.toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(m.x, m.y, m.radius * 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // NIGHT MODE: Clearly visible drifting moonlit valley mist + bioluminescent mushroom breathing
        ctx.globalCompositeOperation = "source-over";
        for (let i = 0; i < 3; i++) {
          const u = ((t * (0.032 + i * 0.012) + i * 0.37) % 1.5) - 0.25;
          const mx = curLayout.coreLeft + curLayout.coreWidth * u;
          const my = 8 + boxH * (0.36 + i * 0.16) + Math.sin(t * 0.4 + i * 2) * 10;
          const rx = curLayout.coreWidth * (0.28 + i * 0.07);
          const ry = boxH * 0.28;
          const mist = ctx.createRadialGradient(mx, my, 4, mx, my, rx);
          mist.addColorStop(0, "rgba(138, 218, 242, 0.14)");
          mist.addColorStop(0.55, "rgba(86, 172, 206, 0.065)");
          mist.addColorStop(1, "rgba(40, 100, 130, 0)");
          ctx.save();
          ctx.translate(mx, my);
          ctx.scale(1, ry / rx);
          ctx.fillStyle = mist;
          ctx.beginPath();
          ctx.arc(0, 0, rx, 0, Math.PI * 2);
          ctx.fill();
          ctx.restore();
        }

        // Balanced bioluminescent breathing shimmer over active mushroom caps (screen blend keeps sprites crisp)
        const glowDensity = Math.max(0.24, Math.min(1, 10 / Math.max(10, emitters.length)));
        ctx.globalCompositeOperation = "screen";
        for (let i = 0; i < emitters.length; i++) {
          const em = emitters[i];
          const pulse = 0.5 + 0.5 * Math.sin(t * (1.45 + (i % 4) * 0.28) + i * 1.4);
          const r = em.capR * (1.35 + 0.35 * pulse);
          const g = ctx.createRadialGradient(em.x, em.y, 1, em.x, em.y, r);
          const innerA = Math.round((0.08 + 0.11 * pulse) * glowDensity * 255)
            .toString(16)
            .padStart(2, "0");
          const midA = Math.round((0.03 + 0.05 * pulse) * glowDensity * 255)
            .toString(16)
            .padStart(2, "0");
          g.addColorStop(0, `${curPal.glow}${innerA}`);
          g.addColorStop(0.55, `${curPal.primary}${midA}`);
          g.addColorStop(1, `${curPal.glow}00`);
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(em.x, em.y, r, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.restore();

      // 1. Fine rising spores drifting upward from active mushrooms & dissolving into air
      if (emitters.length > 0) {
        const activeSpores = Math.min(SPORE_COUNT, Math.max(14, emitters.length * 6));
        for (let i = 0; i < activeSpores; i++) {
          const s = spores[i];
          s.age += dt;
          s.y += s.vy * dt;
          const drawX = s.x + Math.sin(t * s.swayFreq + s.phase) * s.swayAmp;

          if (s.age >= s.maxAge || s.y < -8) {
            spores[i] = spawnSpore(false);
            continue;
          }

          const life = s.age / s.maxAge;
          const fadeIn = Math.min(1, life / 0.16);
          const fadeOut = Math.max(0, 1 - Math.max(0, life - 0.42) / 0.58);
          const alpha = fadeIn * fadeOut * fadeOut * (isNight ? 0.85 : 0.72);
          if (alpha < 0.02) continue;

          // Subtle micro-glow halo around fine spore
          ctx.fillStyle = s.useAccent ? curPal.accent : curPal.primary;
          ctx.globalAlpha = alpha * (isNight ? 0.34 : 0.22);
          ctx.beginPath();
          ctx.arc(drawX, s.y, s.radius * 2.1, 0, Math.PI * 2);
          ctx.fill();

          // Crisp dust-fine spore speck
          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(drawX, s.y, s.radius, 0, Math.PI * 2);
          ctx.fill();
        }

        // Purchase-triggered subtle spore puffs drifting gently upward from active caps
        if (sporePuffQueueRef.current > 0) {
          sporePuffQueueRef.current -= 1;
          for (let p = 0; p < 14; p++) {
            const em = emitters[p % emitters.length];
            const spreadAng = -Math.PI * 0.5 + (Math.random() - 0.5) * 1.15;
            const speed = 22 + Math.random() * 28;
            puffSpores.push({
              x: em.x + (Math.random() - 0.5) * em.capR * 1.1,
              y: em.y - em.capR * 0.35,
              vx: Math.cos(spreadAng) * speed,
              vy: Math.sin(spreadAng) * speed,
              age: 0,
              maxAge: 1.4 + Math.random() * 1.3,
              radius: 0.9 + Math.random() * 1.0,
              useAccent: Math.random() < 0.45,
            });
          }
        }

        for (let i = puffSpores.length - 1; i >= 0; i--) {
          const ps = puffSpores[i];
          ps.age += dt;
          if (ps.age >= ps.maxAge || ps.y < -8) {
            puffSpores.splice(i, 1);
            continue;
          }
          // Gentle air drag slows the initial burst into a dreamy upward drift
          ps.vx *= Math.max(0.9, 1 - 1.4 * dt);
          ps.vy = ps.vy * Math.max(0.92, 1 - 0.9 * dt) - 4 * dt;
          ps.x += ps.vx * dt;
          ps.y += ps.vy * dt;

          const life = ps.age / ps.maxAge;
          const alpha = Math.min(1, life / 0.12) * Math.pow(1 - life, 1.5) * (isNight ? 0.95 : 0.82);
          if (alpha < 0.02) continue;

          ctx.fillStyle = ps.useAccent ? curPal.accent : curPal.primary;
          ctx.globalAlpha = alpha * 0.35;
          ctx.beginPath();
          ctx.arc(ps.x, ps.y, ps.radius * 2.4, 0, Math.PI * 2);
          ctx.fill();

          ctx.globalAlpha = alpha;
          ctx.beginPath();
          ctx.arc(ps.x, ps.y, ps.radius, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.globalAlpha = 1;
      }

      // 2. Night Mode Fireflies: larger, wandering freely in and out of the view
      if (isNight) {
        const airBottom = curLayout.horizonY + 12;
        for (let i = 0; i < fireflies.length; i++) {
          const f = fireflies[i];
          const steer = Math.sin(t * f.turnFreq + f.turnPhase) * 14;
          f.vx += Math.cos(t * 0.45 + f.turnPhase) * 6 * dt;
          f.vy += steer * dt;

          const spd = Math.hypot(f.vx, f.vy);
          if (spd > 38) {
            f.vx = (f.vx / spd) * 38;
            f.vy = (f.vy / spd) * 38;
          } else if (spd < 10) {
            f.vx *= 1.05;
            f.vy *= 1.05;
          }

          if (f.y > airBottom - 16) {
            f.vy -= 24 * dt;
          }

          f.x += f.vx * dt;
          f.y += f.vy * dt;

          if (
            f.x < -55 ||
            f.x > curSize.width + 55 ||
            f.y < -45 ||
            f.y > airBottom + 36
          ) {
            fireflies[i] = spawnFirefly(true);
            continue;
          }

          const pulse = 0.25 + 0.75 * (0.5 + 0.5 * Math.sin(t * f.pulseFreq + f.pulsePhase));
          const haloR = (12 + f.size * 5) * (0.72 + 0.35 * pulse);
          const halo = ctx.createRadialGradient(f.x, f.y, 0.5, f.x, f.y, haloR);
          if (f.warm) {
            halo.addColorStop(0, `rgba(255, 246, 170, ${(0.9 * pulse).toFixed(3)})`);
            halo.addColorStop(0.28, `rgba(218, 242, 112, ${(0.34 * pulse).toFixed(3)})`);
            halo.addColorStop(1, "rgba(180, 220, 80, 0)");
          } else {
            halo.addColorStop(0, `rgba(215, 255, 248, ${(0.84 * pulse).toFixed(3)})`);
            halo.addColorStop(0.28, `rgba(120, 238, 228, ${(0.30 * pulse).toFixed(3)})`);
            halo.addColorStop(1, "rgba(90, 210, 210, 0)");
          }
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(f.x, f.y, haloR, 0, Math.PI * 2);
          ctx.fill();

          ctx.fillStyle = f.warm
            ? `rgba(255, 252, 215, ${(0.96 * pulse).toFixed(3)})`
            : `rgba(235, 255, 252, ${(0.94 * pulse).toFixed(3)})`;
          ctx.beginPath();
          ctx.arc(f.x, f.y, f.size * (0.78 + 0.32 * pulse), 0, Math.PI * 2);
          ctx.fill();
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, []);

  // Draw the 2.5D Hybrid Scene: ~20% tilted Voronoi surface + ~80% subterranean ant-farm cutaway
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const {
      surfaceTopY,
      horizonY,
      coreLeft,
      coreRight,
      coreWidth,
      soilTopY,
      soilHeight,
      taprootLocalX,
    } = layout;

    const scopedHistory = focusedYear
      ? history.filter((h) => h.date.slice(0, 4) === focusedYear)
      : history;
    const firstPositiveIdx = scopedHistory.findIndex((h) => h.shares > 0.0001);
    const scopedLo = Math.max(0, Math.min(scopedDates.length - 1, Math.floor(scopedIndex)));
    const scopedFrac = Math.max(0, Math.min(1, scopedIndex - scopedLo));
    const anchorDate = scopedDates[scopedLo] ?? currentDate;
    let progress = 0;
    if (firstPositiveIdx !== -1 && currentDate >= scopedHistory[firstPositiveIdx].date) {
      const activeHistory = scopedHistory.slice(firstPositiveIdx);
      const totalSpan = Math.max(1, activeHistory.length - 1);
      let activeIdx = activeHistory.findIndex((h) => h.date > anchorDate);
      if (activeIdx === -1) activeIdx = activeHistory.length;
      const smoothPos = Math.min(totalSpan, Math.max(0, activeIdx - 1) + scopedFrac);
      progress = Math.max(0.015, Math.min(1, smoothPos / totalSpan));
    }

    const isNightMode = theme === "night";

    ctx.save();
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background outer frame (warm woodland espresso in Day, deep midnight slate in Night)
    ctx.fillStyle = isNightMode ? "#080b10" : "#13110c";
    ctx.fillRect(0, 0, size.width, size.height);

    // 1. Subterranean Ant-Farm Cutaway Box: concept-art stepped 32-bit geological strata + pebbles
    ctx.save();
    drawSoilCutawayStrata(
      ctx,
      theme,
      coreLeft,
      soilTopY,
      coreWidth,
      soilHeight,
      soilScrollTop,
      primaryNetwork.yearBands
    );

    // Clip quarter/month labels & YTD horizon to the visible soil cutaway
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, soilTopY, size.width, soilHeight);
    ctx.clip();

    primaryNetwork.yearBands.forEach((band) => {
      const y0 = soilTopY + band.yStart - soilScrollTop;
      const bandH = Math.max(24, band.yEnd - band.yStart);
      if (y0 + bandH < soilTopY || y0 > soilTopY + soilHeight) return;

      // In Single-Year mode, draw quarter/month labels on the canvas (All-Years uses interactive clickable year buttons)
      if (!band.clickable) {
        ctx.fillStyle = isNightMode
          ? "rgba(186, 198, 214, 0.72)"
          : "rgba(226, 210, 182, 0.78)";
        ctx.font = `600 12px "JetBrains Mono", ui-monospace, monospace`;
        ctx.textAlign = "right";
        ctx.textBaseline = "top";
        ctx.fillText(band.label, coreLeft - 14, y0 + 8);
        if (band.sublabel) {
          ctx.fillStyle = isNightMode
            ? "rgba(142, 155, 176, 0.55)"
            : "rgba(182, 166, 138, 0.60)";
          ctx.font = `500 10px "JetBrains Mono", ui-monospace, monospace`;
          ctx.fillText(band.sublabel, coreLeft - 14, y0 + 24);
        }
      }
    });

    // Subtle YTD horizon indicator when viewing the current year
    if (primaryNetwork.isYtd && primaryNetwork.latestDateY > 12) {
      const ytdY = soilTopY + primaryNetwork.latestDateY - soilScrollTop;
      ctx.strokeStyle = `${palette.glow}55`;
      ctx.setLineDash([4, 5]);
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(coreLeft, ytdY);
      ctx.lineTo(coreRight, ytdY);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = palette.accent;
      ctx.font = `600 10px "JetBrains Mono", ui-monospace, monospace`;
      ctx.textAlign = "right";
      ctx.textBaseline = "bottom";
      ctx.fillText("TODAY · YTD", coreRight - 10, ytdY - 4);
    }
    ctx.restore();

    // Color-matched atmospheric glow inside soil core
    const soilGlow = ctx.createRadialGradient(
      coreLeft + coreWidth * 0.5,
      soilTopY + soilHeight * 0.35,
      10,
      coreLeft + coreWidth * 0.5,
      soilTopY + soilHeight * 0.5,
      coreWidth * 0.62
    );
    soilGlow.addColorStop(0, `${palette.primary}1a`);
    soilGlow.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = soilGlow;
    ctx.fillRect(coreLeft, soilTopY, coreWidth, soilHeight);

    // Draw tip-growing dendritic mycelium + branching-point purchase nodes (only after first purchase!)
    if (progress > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(coreLeft, soilTopY, coreWidth, soilHeight);
      ctx.clip();
      ctx.translate(coreLeft, soilTopY - soilScrollTop);
      drawMyceliumToCanvas(ctx, primaryNetwork, palette, progress, false, hoveredNode?.id ?? null);
      ctx.restore();
    }

    // Subtle crisp cutaway frame borders
    ctx.strokeStyle = isNightMode
      ? "rgba(130, 195, 225, 0.14)"
      : "rgba(240, 224, 175, 0.16)";
    ctx.lineWidth = 1;
    ctx.strokeRect(coreLeft, soilTopY, coreWidth, soilHeight);
    ctx.restore();

    // 3. Tall 2.5D Pacific Northwest Evergreen Forest Backdrop (Day w/ sunbeams, Night moonlit)
    const backdropImg = backdropsRef.current[theme];
    ctx.save();
    ctx.beginPath();
    ctx.roundRect(coreLeft, 8, coreWidth, horizonY - 8, [10, 10, 0, 0]);
    ctx.clip();

    if (backdropImg && backdropImg.naturalWidth > 0) {
      const boxW = coreWidth;
      const boxH = horizonY - 8;
      // Cover-fit bottom-aligned so mossy fallen logs & ferns sit right along horizonY!
      const imgAspect = backdropImg.naturalWidth / backdropImg.naturalHeight;
      const boxAspect = boxW / Math.max(1, boxH);
      let drawW = boxW;
      let drawH = boxH;
      let drawX = coreLeft;
      let drawY = 8;
      if (boxAspect > imgAspect) {
        drawW = boxW;
        drawH = boxW / imgAspect;
        // Anchor near bottom so ferns & mossy logs stay framed right along the horizon
        drawY = horizonY - drawH;
      } else {
        drawH = boxH;
        drawW = boxH * imgAspect;
        drawX = coreLeft + (boxW - drawW) * 0.5;
        drawY = 8;
      }
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(backdropImg, drawX, drawY, drawW, drawH);
    } else {
      const skyGrad = ctx.createLinearGradient(0, 8, 0, horizonY);
      if (isNightMode) {
        skyGrad.addColorStop(0, "#0b1a26");
        skyGrad.addColorStop(1, "#0d1f1e");
      } else {
        skyGrad.addColorStop(0, "#243528");
        skyGrad.addColorStop(1, "#182414");
      }
      ctx.fillStyle = skyGrad;
      ctx.fillRect(coreLeft, 8, coreWidth, horizonY - 8);
    }

    // Subtle ground-line grounding shade along the bottom ~36px so mushrooms sit naturally in the moss
    const groundShade = ctx.createLinearGradient(0, horizonY - 40, 0, horizonY);
    groundShade.addColorStop(0, "rgba(0, 0, 0, 0)");
    groundShade.addColorStop(1, isNightMode ? "rgba(4, 10, 14, 0.72)" : "rgba(10, 16, 8, 0.55)");
    ctx.fillStyle = groundShade;
    ctx.fillRect(coreLeft, horizonY - 40, coreWidth, 40);
    ctx.restore();

    // Subtle framing border around forest viewport
    ctx.save();
    ctx.strokeStyle = isNightMode ? "rgba(130, 195, 225, 0.14)" : "rgba(240, 224, 175, 0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.roundRect(coreLeft, 8, coreWidth, horizonY - 8, [10, 10, 0, 0]);
    ctx.stroke();
    ctx.restore();

    // 3b. Dedicated 32-bit 2.5D Foreground Mossy Woodland Knoll Overlay
    //     Pixel-exact luminous alpha-silhouette outline hugging every grass tuft & border BEHIND the turf!
    const turfH = Math.round(Math.min(138, Math.max(88, (horizonY - 8) * 0.52)));
    const turfTopY = horizonY - turfH;

    const turfTopAt = (x: number): number => {
      const u = Math.max(0, Math.min(1, (x - coreLeft) / Math.max(1, coreWidth)));
      const fIdx = u * (TURF_RIDGE_Y.length - 1);
      const i0 = Math.floor(fIdx);
      const i1 = Math.min(TURF_RIDGE_Y.length - 1, i0 + 1);
      const frac = fIdx - i0;
      const normY = TURF_RIDGE_Y[i0] * (1 - frac) + TURF_RIDGE_Y[i1] * frac;
      return turfTopY + normY * turfH;
    };

    const turfImg = isNightMode ? backdropsRef.current.turfNight : backdropsRef.current.turfDay;
    const rimColor = isNightMode ? palette.glow : palette.primary;
    const SHOW_TURF_HIGHLIGHT = false;

    if (turfImg && turfImg.naturalWidth > 0) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(coreLeft - 2, 8, coreWidth + 4, horizonY - 6);
      ctx.clip();
      ctx.imageSmoothingEnabled = false;

      if (SHOW_TURF_HIGHLIGHT) {
        // Cache a solid rimColor-tinted copy of turfImg's exact alpha silhouette
        const cacheKey = `${theme}::${rimColor}::${turfImg.naturalWidth}x${turfImg.naturalHeight}`;
        let silCanvas =
          turfSilhouetteCacheRef.current?.key === cacheKey
            ? turfSilhouetteCacheRef.current.canvas
            : null;
        if (!silCanvas) {
          silCanvas = document.createElement("canvas");
          silCanvas.width = turfImg.naturalWidth;
          silCanvas.height = turfImg.naturalHeight;
          const sctx = silCanvas.getContext("2d");
          if (sctx) {
            sctx.drawImage(turfImg, 0, 0);
            sctx.globalCompositeOperation = "source-in";
            sctx.fillStyle = rimColor;
            sctx.fillRect(0, 0, silCanvas.width, silCanvas.height);
          }
          turfSilhouetteCacheRef.current = { key: cacheKey, canvas: silCanvas };
        }

        // 1. Soft backlit glow aura radiating behind the exact grass silhouette
        ctx.save();
        ctx.shadowColor = palette.glow;
        ctx.shadowBlur = isNightMode ? 14 : 10;
        ctx.globalAlpha = isNightMode ? 0.62 : 0.45;
        ctx.drawImage(silCanvas, coreLeft, turfTopY - 2, coreWidth, turfH);
        ctx.restore();

        // 2. Crisp 2px pixel-exact alpha-silhouette outline following every transparent grass blade & border
        ctx.save();
        ctx.globalAlpha = isNightMode ? 0.92 : 0.86;
        const d = 1.8;
        const offsets: [number, number][] = [
          [0, -d],
          [-d, -d * 0.7],
          [d, -d * 0.7],
          [-d, 0],
          [d, 0],
          [0, d],
        ];
        for (const [ox, oy] of offsets) {
          ctx.drawImage(silCanvas, coreLeft + ox, turfTopY + oy, coreWidth, turfH);
        }
        ctx.restore();
      }

      // 3. Draw the crisp 32-bit illustrated mossy woodland knoll PNG ON TOP
      ctx.drawImage(turfImg, coreLeft, turfTopY, coreWidth, turfH);
      ctx.restore();
    }

    if (SHOW_TURF_HIGHLIGHT) {
      // Crisp bottom horizon seam + vertical turf-edge borders matching the silhouette rim
      ctx.save();
      ctx.lineCap = "round";
      ctx.lineWidth = 5;
      ctx.strokeStyle = `${palette.glow}${isNightMode ? "2e" : "20"}`;
      ctx.beginPath();
      ctx.moveTo(coreLeft, horizonY);
      ctx.lineTo(coreRight, horizonY);
      ctx.stroke();

      ctx.lineWidth = 1.8;
      ctx.strokeStyle = isNightMode ? `${palette.glow}ee` : `${palette.primary}ee`;
      ctx.beginPath();
      ctx.moveTo(coreLeft, turfTopAt(coreLeft));
      ctx.lineTo(coreLeft, horizonY);
      ctx.lineTo(coreRight, horizonY);
      ctx.lineTo(coreRight, turfTopAt(coreRight));
      ctx.stroke();
      ctx.restore();
    }

    // 4. 32-bit mushrooms fruiting along the tilted mossy knoll:
    //    Matches the Forest Floor's Fixed Reference-Price Normalization count (uncapped,
    //    scalable via `normalizationScale`), starting with the hero mushroom over the taproot
    //    and sprouting organic colonies (50% singles, 40% pairs, 10% trios with ±5° lean).
    const continuousCount = computeContinuousMushroomCount(
      currentShares,
      currentShares * (species.reference_price || 1),
      maxTotalNormalized,
      normalizationScale
    );
    const totalCount = currentShares <= 0.0001 ? 0 : Math.max(1, Math.ceil(continuousCount));

    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (totalCount === 0) {
      emittersRef.current = [];
    } else {
      const placements: {
        x: number;
        y: number;
        scale: number;
        variant: 0 | 1 | 2;
        flipX: boolean;
        tiltRad: number;
      }[] = [];

      // Rank 0: Hero fruiting mushroom directly over the left-edge taproot origin, rooted in the mossy knoll
      const heroAge = Math.max(0, continuousCount);
      const heroGrowT = Math.min(1, heroAge / 2.0);
      const heroEased = heroGrowT * heroGrowT * (3 - 2 * heroGrowT);
      const heroScale = 0.76 + heroEased * 0.64;
      const heroX = coreLeft + taprootLocalX;
      placements.push({
        x: heroX,
        y: Math.min(horizonY - 12, turfTopAt(heroX) + 18),
        scale: heroScale,
        variant: 0,
        flipX: false,
        tiltRad: 0,
      });

      // Ranks 1..totalCount-1: deterministic colonies (50% singles, 40% pairs, 10% trios)
      // distributed evenly along the mossy knoll via golden-ratio low-discrepancy X placement
      const rand = mulberry32(hashString(`substrate::knoll::${ticker}`));
      const goldenFrac = 0.6180339887498949;
      const xSeed = rand();
      const fiveDegRad = (5 * Math.PI) / 180;

      let nextRank = 1;
      let colonyIdx = 0;
      while (nextRank < totalCount) {
        const sizeRoll = rand();
        const colonySize = sizeRoll < 0.50 ? 1 : sizeRoll < 0.90 ? 2 : 3;

        // Low-discrepancy horizontal position across the mossy knoll (0.14..0.90 of coreWidth)
        const baseU = (xSeed + colonyIdx * goldenFrac) % 1;
        const jitterU = (rand() - 0.5) * 0.06;
        const anchorU = Math.max(0.14, Math.min(0.90, 0.14 + baseU * 0.76 + jitterU));
        const anchorRow = 0.16 + rand() * 0.62;
        const anchorX = coreLeft + anchorU * coreWidth;

        for (let m = 0; m < colonySize; m++) {
          const isLeader = m === 0;
          const variant = Math.floor(rand() * 3) as 0 | 1 | 2;
          const flipX = rand() < 0.5;
          const baseScale = isLeader
            ? 0.84 + rand() * 0.28
            : 0.64 + rand() * 0.30;
          const sideSign = m === 1 ? (rand() < 0.5 ? -1 : 1) : (m === 2 ? -1 : 1);
          const dxPx = isLeader ? 0 : sideSign * (13 + rand() * 14);
          const dRow = isLeader ? 0 : (rand() - 0.5) * 0.24;

          if (nextRank < totalCount) {
            const age = Math.max(0, continuousCount - nextRank);
            const growT = Math.min(1, age / 2.6);
            const easedGrow = growT * growT * (3 - 2 * growT);
            const growth = 0.08 + easedGrow * 0.92;

            const px = Math.max(coreLeft + 36, Math.min(coreLeft + coreWidth - 28, anchorX + dxPx));
            const row = Math.max(0.10, Math.min(0.84, anchorRow + dRow));
            const ridgeY = turfTopAt(px);
            // Keep mushrooms squarely inside the lush green mossy band above the dark soil lip
            const mossDepth = Math.min(36, Math.max(16, (horizonY - ridgeY) * 0.58));
            const py = ridgeY + 5 + row * mossDepth;
            const depthScale = 0.84 + row * 0.28;

            placements.push({
              x: px,
              y: py,
              scale: baseScale * depthScale * growth,
              variant,
              flipX,
              tiltRad: isLeader ? 0 : (dxPx >= 0 ? fiveDegRad : -fiveDegRad),
            });
          }
          nextRank++;
        }
        colonyIdx++;
      }

      placements.sort((a, b) => a.y - b.y);
      emittersRef.current = placements.map((p) => {
        const s = Math.max(5, Math.round(66 * p.scale));
        return { x: p.x, y: p.y - s * 0.45, capR: Math.max(6, s * 0.36) };
      });
      const isNight = theme === "night";

      // Pass 1 (Night only): Draw all bioluminescent halos & ground pools BEHIND all mushroom sprites
      // with screen blending so a rich luminous aura frames the silhouettes without obscuring any cap.
      if (isNight) {
        const haloDensity = Math.max(0.45, Math.min(1, Math.sqrt(12 / Math.max(12, placements.length))));
        const haloInnerHex = Math.round(0.48 * haloDensity * 255).toString(16).padStart(2, "0");
        const haloMidHex = Math.round(0.22 * haloDensity * 255).toString(16).padStart(2, "0");
        const poolHex = Math.round(0.36 * haloDensity * 255).toString(16).padStart(2, "0");

        ctx.save();
        ctx.globalCompositeOperation = "screen";
        for (const p of placements) {
          const s = Math.max(5, Math.round(66 * p.scale));
          const capY = p.y - s * 0.50;
          const haloR = Math.max(18, s * 1.18);
          const halo = ctx.createRadialGradient(p.x, capY, 2, p.x, capY, haloR);
          halo.addColorStop(0, `${palette.glow}${haloInnerHex}`);
          halo.addColorStop(0.45, `${palette.primary}${haloMidHex}`);
          halo.addColorStop(1, `${palette.glow}00`);
          ctx.fillStyle = halo;
          ctx.beginPath();
          ctx.arc(p.x, capY, haloR, 0, Math.PI * 2);
          ctx.fill();

          const poolR = Math.max(10, s * 0.58);
          const pool = ctx.createRadialGradient(p.x, p.y - 2, 1, p.x, p.y - 2, poolR);
          pool.addColorStop(0, `${palette.glow}${poolHex}`);
          pool.addColorStop(1, `${palette.glow}00`);
          ctx.fillStyle = pool;
          ctx.beginPath();
          ctx.ellipse(p.x, p.y - 2, poolR, poolR * 0.36, 0, 0, Math.PI * 2);
          ctx.fill();
        }
        ctx.restore();
      }

      // Pass 2: Draw contact shadows and crisp mushroom sprites on top of all ambient halos
      for (const p of placements) {
        const sprite = getMushroomSprite(species.morphology, palette, p.variant);
        const s = Math.max(5, Math.round(66 * p.scale));

        // Ground contact shadow rooting each mushroom into the mossy topsoil turf
        ctx.fillStyle = isNight ? "rgba(3, 8, 10, 0.62)" : "rgba(10, 14, 6, 0.50)";
        ctx.beginPath();
        ctx.ellipse(p.x, p.y - 2, Math.max(3, s * 0.28), Math.max(1.5, s * 0.09), 0, 0, Math.PI * 2);
        ctx.fill();

        if (p.flipX || p.tiltRad !== 0) {
          ctx.save();
          ctx.translate(Math.round(p.x), Math.round(p.y));
          if (p.tiltRad !== 0) {
            ctx.rotate(p.tiltRad);
          }
          if (p.flipX) {
            ctx.scale(-1, 1);
          }
          ctx.drawImage(sprite, Math.round(-s / 2), Math.round(-s * 0.86), s, s);
          ctx.restore();
        } else {
          ctx.drawImage(sprite, Math.round(p.x - s / 2), Math.round(p.y - s * 0.86), s, s);
        }
      }
    }
    ctx.restore();

    // 5. Focused Ticker Title floating cleanly in the upper-center misty forest clearing
    ctx.save();
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    const titleX = coreLeft + coreWidth * 0.5;
    const titleY = Math.max(54, horizonY * 0.36);
    ctx.font = `700 22px "Inter", system-ui, sans-serif`;
    ctx.fillStyle = "rgba(0, 0, 0, 0.55)";
    ctx.fillText(ticker, titleX + 1, titleY + 1.5);
    ctx.fillStyle = isNightMode ? palette.accent : "#fff7e2";
    ctx.fillText(ticker, titleX, titleY);
    ctx.restore();

    ctx.restore();
  }, [
    ticker,
    species,
    palette,
    primaryNetwork,
    history,
    focusedYear,
    currentDate,
    scopedIndex,
    scopedDates,
    currentShares,
    maxTotalNormalized,
    normalizationScale,
    layout,
    size,
    spriteVersion,
    backdropVersion,
    hoveredNode,
    theme,
    soilScrollTop,
  ]);

  // Hit-test pointer against active branching-point purchase nodes in the right mycelium pane
  const handlePanePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const el = myceliumPaneRef.current;
    if (!el || primaryNetwork.nodes.length === 0) return;
    const rect = el.getBoundingClientRect();
    const localX = e.clientX - rect.left - layout.coreLeft;
    const viewLocalY = e.clientY - rect.top - layout.soilTopY;

    if (localX < 0 || localX > layout.coreWidth || viewLocalY < 0 || viewLocalY > layout.soilHeight) {
      if (hoveredNode) setHoveredNode(null);
      return;
    }

    const localY = viewLocalY + soilScrollTop;

    const scopedHistory = focusedYear
      ? history.filter((h) => h.date.slice(0, 4) === focusedYear)
      : history;
    const firstPositiveIdx = scopedHistory.findIndex((h) => h.shares > 0.0001);
    const scopedLo = Math.max(0, Math.min(scopedDates.length - 1, Math.floor(scopedIndex)));
    const scopedFrac = Math.max(0, Math.min(1, scopedIndex - scopedLo));
    const anchorDate = scopedDates[scopedLo] ?? currentDate;
    let progress = 0;
    if (firstPositiveIdx !== -1 && currentDate >= scopedHistory[firstPositiveIdx].date) {
      const activeHistory = scopedHistory.slice(firstPositiveIdx);
      const totalSpan = Math.max(1, activeHistory.length - 1);
      let activeIdx = activeHistory.findIndex((h) => h.date > anchorDate);
      if (activeIdx === -1) activeIdx = activeHistory.length;
      const smoothPos = Math.min(totalSpan, Math.max(0, activeIdx - 1) + scopedFrac);
      progress = Math.max(0.015, Math.min(1, smoothPos / totalSpan));
    }

    const closest = hitTestPurchaseBranch(primaryNetwork, localX, localY, progress);

    if (closest?.id !== hoveredNode?.id) {
      setHoveredNode(closest);
    }
  };

  const handleJumpToPurchase = (node: PurchaseNode) => {
    const exactIdx = scopedDates.indexOf(node.date);
    if (exactIdx !== -1) {
      onChangeScopedIndex(exactIdx);
      return;
    }
    // Fallback to nearest date <= node.date in current scoped timeline
    let bestIdx = 0;
    for (let i = 0; i < scopedDates.length; i++) {
      if (scopedDates[i] <= node.date) bestIdx = i;
      else break;
    }
    onChangeScopedIndex(bestIdx);
  };

  const renderNavControls = () => (
    <>
      {!focusedYear && totalYearsCount > 2 && (
        <div className="granularity-toggle" role="group" aria-label="Root cutaway vertical zoom">
          <button
            type="button"
            className="granularity-btn"
            title="Zoom out (show more years)"
            disabled={effectiveVisibleYears >= totalYearsCount}
            onClick={() => setVisibleYears((v) => Math.min(totalYearsCount, v + 1))}
          >
            <ZoomOut size={13} />
          </button>
          <button
            type="button"
            className={`granularity-btn ${effectiveVisibleYears < totalYearsCount ? "granularity-btn--active" : ""}`}
            title={
              effectiveVisibleYears >= totalYearsCount
                ? "Reset to 5-year view"
                : "Zoom out to show all years"
            }
            onClick={() =>
              setVisibleYears((v) =>
                v >= totalYearsCount ? Math.min(5, totalYearsCount) : totalYearsCount
              )
            }
          >
            {effectiveVisibleYears >= totalYearsCount
              ? `All (${totalYearsCount}Y)`
              : `${effectiveVisibleYears}Y`}
          </button>
          <button
            type="button"
            className="granularity-btn"
            title="Zoom in (taller year sections)"
            disabled={effectiveVisibleYears <= Math.min(2, totalYearsCount)}
            onClick={() =>
              setVisibleYears((v) => Math.max(Math.min(2, totalYearsCount), v - 1))
            }
          >
            <ZoomIn size={13} />
          </button>
        </div>
      )}
      {focusedYear && (
        <>
          <button
            type="button"
            className="btn-ghost btn-ghost--active"
            onClick={() => onSelectYear(null)}
          >
            <ArrowLeft size={15} />
            <span>All Years</span>
          </button>

          <div className="granularity-toggle" role="group" aria-label="Year stratum granularity">
            <button
              type="button"
              className={`granularity-btn ${yearGranularity === "quarters" ? "granularity-btn--active" : ""}`}
              onClick={() => setYearGranularity("quarters")}
            >
              Quarters
            </button>
            <button
              type="button"
              className={`granularity-btn ${yearGranularity === "months" ? "granularity-btn--active" : ""}`}
              onClick={() => setYearGranularity("months")}
            >
              Months
            </button>
          </div>
        </>
      )}
    </>
  );

  return (
    <div
      className={`antfarm-stage antfarm-stage--split ${leftPaneCollapsed ? "antfarm-stage--collapsed" : ""}`}
    >
      {/* Left Pane: Navigation + Right-Aligned Stock Title + Synchronized Share Graph + Neighbors */}
      {!leftPaneCollapsed && (
        <div className="antfarm-left-pane">
          <div className="antfarm-left-header">
            <div className="antfarm-nav-group">{renderNavControls()}</div>

            <div className="antfarm-title-chip antfarm-title-chip--left">
              <span className="antfarm-dot" style={{ backgroundColor: palette.glow }} />
              <span className="antfarm-name">{species.display_name}</span>
              {focusedYear && (
                <span className="antfarm-year-pill" style={{ borderColor: `${palette.glow}66`, color: palette.accent }}>
                  {focusedYear}
                  {primaryNetwork.isYtd ? " YTD" : ""}
                </span>
              )}
            </div>
          </div>

          <FloatingShareChart
            variant="docked"
            dates={scopedDates}
            currentIndex={scopedIndex}
            onChangeIndex={onChangeScopedIndex}
            focusedTicker={ticker}
            focusedYear={focusedYear}
            isYtd={isYtd}
            timeframe={timeframe}
            onSelectTimeframe={onSelectTimeframe}
            activeShares={currentShares}
            seriesValues={seriesValues}
            accentColor={palette.glow}
          />

          {neighbors.length > 0 && (
            <div className="antfarm-neighbors-bar" aria-label="Neighboring holdings">
              <span className="neighbors-heading">Nearby Holdings</span>
              <div className="neighbors-pill-row">
                {neighbors.map((nb) => {
                  const nbPal = palettesById[nb.species.palette_id] ?? defaultPalette;
                  return (
                    <button
                      key={nb.species.ticker}
                      type="button"
                      className="neighbor-chip"
                      style={{ borderColor: `${nbPal.glow}55`, color: nbPal.accent }}
                      onClick={() => onSelectNeighbor(nb.species.ticker)}
                    >
                      <span className="antfarm-neighbor-ticker">{nb.species.ticker}</span>
                      <span className="antfarm-neighbor-shares">{nb.shares.toFixed(0)} sh</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Right Pane: 2.5D Tilted Surface + Right-Growing Mycelium Cutaway */}
      <div
        ref={myceliumPaneRef}
        className="antfarm-right-pane"
        style={hoveredNode ? { cursor: "pointer" } : undefined}
        onPointerMove={handlePanePointerMove}
        onPointerLeave={() => setHoveredNode(null)}
        onWheel={(e) => {
          if (!focusedYear && totalYearsCount > 2 && (e.ctrlKey || e.metaKey)) {
            e.preventDefault();
            const delta = e.deltaY > 0 ? 1 : -1;
            setVisibleYears((v) =>
              Math.max(Math.min(2, totalYearsCount), Math.min(totalYearsCount, v + delta))
            );
          }
        }}
        onClick={() => {
          if (hoveredNode) {
            handleJumpToPurchase(hoveredNode);
          }
        }}
      >
        <canvas ref={canvasRef} className="antfarm-canvas" />
        <canvas ref={particleCanvasRef} className="antfarm-particles" aria-hidden="true" />

        {/* Divider-edge collapse/expand handle hugging the right border of the chart pane */}
        <button
          type="button"
          className="antfarm-pane-toggle"
          title={leftPaneCollapsed ? "Show share chart pane" : "Collapse share chart pane for full view"}
          aria-label={leftPaneCollapsed ? "Show share chart pane" : "Collapse share chart pane"}
          onClick={(e) => {
            e.stopPropagation();
            setLeftPaneCollapsed((c) => !c);
          }}
        >
          {leftPaneCollapsed ? <PanelLeftOpen size={15} /> : <PanelLeftClose size={15} />}
        </button>

        {/* Upper-left of forest view: Back to Forest Floor (+ Zoom controls when chart pane is collapsed) */}
        <div
          className="antfarm-back-floating"
          style={{ left: `${layout.coreLeft + 10}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <button type="button" className="btn-ghost" onClick={onBack}>
            <ArrowLeft size={16} />
            <span>Forest Floor</span>
          </button>

          {leftPaneCollapsed && renderNavControls()}
        </div>

        {/* Top-right of forest view: Customize Species */}
        <div
          className="antfarm-customizer-anchor antfarm-customizer-anchor--floating"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            className={`btn-ghost ${customizerOpen ? "btn-ghost--active" : ""}`}
            aria-expanded={customizerOpen}
            onClick={() => setCustomizerOpen((v) => !v)}
          >
            <SlidersHorizontal size={15} />
            <span>Customize Species</span>
          </button>

          {customizerOpen && paletteCatalog && (
            <SpeciesCustomizer
              species={species}
              catalog={paletteCatalog}
              onChange={onUpdateSpecies}
              onClose={() => setCustomizerOpen(false)}
            />
          )}
        </div>

        {/* Bottom-right of the mushroom/topsoil view: Pinned Branching Style Picker */}
        <div
          className="antfarm-branch-picker"
          style={{ top: `${Math.max(52, layout.horizonY - 36)}px` }}
          onClick={(e) => e.stopPropagation()}
        >
          <div className="granularity-toggle" role="group" aria-label="Root branching style">
            {BRANCHING_STYLE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                title={opt.description}
                className={`granularity-btn ${branchingStyle === opt.id ? "granularity-btn--active" : ""}`}
                onClick={() => handleSelectBranchingStyle(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {hoveredNode &&
          hoveredNode.y - soilScrollTop >= -8 &&
          hoveredNode.y - soilScrollTop <= layout.soilHeight + 8 && (
            <div
              className="node-tooltip"
              style={{
                left: `${layout.coreLeft + hoveredNode.x}px`,
                top: `${layout.soilTopY + hoveredNode.y - soilScrollTop}px`,
                borderColor: `${palette.glow}88`,
              }}
            >
              <div className="node-tooltip-date">{hoveredNode.label ?? hoveredNode.date}</div>
              <div className="node-tooltip-delta" style={{ color: palette.accent }}>
                +{hoveredNode.delta.toLocaleString(undefined, { maximumFractionDigits: 2 })} Shares
              </div>
              <div className="node-tooltip-total">
                Total: {hoveredNode.shares.toLocaleString(undefined, { maximumFractionDigits: 2 })} sh
              </div>
              <div className="node-tooltip-hint">Click branch to jump to date</div>
            </div>
          )}

        {(!focusedYear || soilContentHeight > layout.soilHeight) && (
          <div
            ref={soilScrollRef}
            className="soil-scroll-overlay"
            style={{
              top: `${layout.soilTopY}px`,
              height: `${layout.soilHeight}px`,
            }}
            onScroll={(e) => setSoilScrollTop(e.currentTarget.scrollTop)}
            aria-label="Scrollable root cutaway strata"
          >
            <div
              className="year-strata-controls"
              style={{ height: `${soilContentHeight}px` }}
              aria-label={!focusedYear ? "Zoom into a specific year" : undefined}
            >
              {!focusedYear &&
                primaryNetwork.yearBands.map((band) => {
                  const top = band.yStart;
                  const height = Math.max(20, band.yEnd - band.yStart);
                  return (
                    <button
                      key={band.id}
                      type="button"
                      className="year-stratum-btn"
                      style={{
                        top: `${top}px`,
                        height: `${height}px`,
                        left: `${Math.max(4, layout.coreLeft - 72)}px`,
                        width: `${layout.coreWidth + 62}px`,
                        ["--year-accent" as string]: palette.glow,
                      }}
                      onClick={(e) => {
                        if (hoveredNode) {
                          e.stopPropagation();
                          handleJumpToPurchase(hoveredNode);
                        } else {
                          onSelectYear(band.id);
                        }
                      }}
                      aria-label={`Zoom into ${band.label}${band.sublabel ? ` (${band.sublabel})` : ""}`}
                    >
                      <span className="year-stratum-label">
                        {band.label}
                        {band.sublabel && <span className="year-ytd-tag">{band.sublabel}</span>}
                      </span>
                    </button>
                  );
                })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
