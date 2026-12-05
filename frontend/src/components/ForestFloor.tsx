import React, { useEffect, useMemo, useRef, useState } from "react";
import { Maximize2, Minus, Plus } from "lucide-react";
import {
  drawInfiniteForestFloor,
  subscribeForestTilesLoaded,
  type ThemeMode,
} from "../engine/forestTiles";
import { sampleRankedSprites } from "../engine/poisson";
import { getMushroomSprite, subscribeSpritesLoaded } from "../engine/sprites";
import {
  computeWeightedVoronoi,
  insetPolygon,
  pointInPolygon,
  type VoronoiCell,
} from "../engine/voronoi";
import type { Palette, SpeciesConfig } from "../types/substrate";

interface ForestFloorProps {
  holdings: Record<string, number>;
  maxTotalPower: number;
  maxTotalNormalized: number;
  birthAnchors: Record<string, { seedX: number; seedY: number }>;
  speciesMap: Record<string, SpeciesConfig>;
  palettesById: Record<string, Palette>;
  defaultPalette: Palette;
  onSelectTicker: (ticker: string) => void;
  isFocusedMode: boolean;
  theme: ThemeMode;
}

interface Camera {
  x: number;
  y: number;
  scale: number;
}

const MIN_SCALE = 0.55;
const MAX_SCALE = 3.0;

/**
 * Trace a sleek, tightly packed soap-bubble contour by rounding ONLY the corners
 * of the Voronoi polygon (controlled arc fillet) so shared edges press tightly
 * right up against neighboring bubbles with minimal gap.
 */
function traceRoundedPolygon(
  ctx: CanvasRenderingContext2D,
  poly: { x: number; y: number }[],
  maxCornerRadius = 18
): void {
  const n = poly.length;
  if (n < 3) return;

  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const prev = poly[(i - 1 + n) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];

    const v1x = prev.x - curr.x;
    const v1y = prev.y - curr.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);

    // Tight, sleek corner fillet capped at 28% of the shorter adjacent edge
    const r = Math.min(maxCornerRadius, len1 * 0.28, len2 * 0.28);
    const p1x = curr.x + (len1 > 0.001 ? (v1x / len1) * r : 0);
    const p1y = curr.y + (len1 > 0.001 ? (v1y / len1) * r : 0);
    const p2x = curr.x + (len2 > 0.001 ? (v2x / len2) * r : 0);
    const p2y = curr.y + (len2 > 0.001 ? (v2y / len2) * r : 0);

    if (i === 0) {
      ctx.moveTo(p1x, p1y);
    } else {
      ctx.lineTo(p1x, p1y);
    }
    ctx.quadraticCurveTo(curr.x, curr.y, p2x, p2y);
  }
  ctx.closePath();
}

export const ForestFloor: React.FC<ForestFloorProps> = ({
  holdings,
  maxTotalPower,
  maxTotalNormalized,
  birthAnchors,
  speciesMap,
  palettesById,
  defaultPalette,
  onSelectTicker,
  isFocusedMode,
  theme,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fireflyCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const lightMaskRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 1200, height: 700 });
  const [hoveredTicker, setHoveredTicker] = useState<string | null>(null);
  const [camera, setCamera] = useState<Camera>({ x: 0, y: 0, scale: 1 });
  const [isDragging, setIsDragging] = useState(false);
  const [spriteVersion, setSpriteVersion] = useState(0);
  const [tileVersion, setTileVersion] = useState(0);

  // Refs for continuous zero-reset firefly animation while scrubbing timeline or panning
  const cellsRef = useRef<VoronoiCell[]>([]);
  const cameraRef = useRef<Camera>(camera);
  const sizeRef = useRef(size);
  cameraRef.current = camera;
  sizeRef.current = size;

  useEffect(() => subscribeSpritesLoaded(() => setSpriteVersion((v) => v + 1)), []);
  useEffect(() => subscribeForestTilesLoaded(() => setTileVersion((v) => v + 1)), []);

  const dragRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startCamX: number;
    startCamY: number;
  }>({
    active: false,
    moved: false,
    pointerId: -1,
    startClientX: 0,
    startClientY: 0,
    startCamX: 0,
    startCamY: 0,
  });

  useEffect(() => {
    const el = containerRef.current;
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

  const cells: VoronoiCell[] = useMemo(() => {
    // Only render active holdings with > 0 shares on this snapshot date
    // (unpurchased and fully sold holdings are omitted from the Forest Floor)
    const tickers = Object.keys(holdings)
      .filter((t) => Boolean(speciesMap[t]) && holdings[t] > 0.0001)
      .sort();
    const inputs = tickers.map((ticker) => {
      const sp = speciesMap[ticker];
      const anchor = birthAnchors[ticker];
      return {
        ticker,
        seedX: anchor ? anchor.seedX : sp.seed_x,
        seedY: anchor ? anchor.seedY : sp.seed_y,
        shares: holdings[ticker],
        referencePrice: sp.reference_price ?? 1,
      };
    });
    return computeWeightedVoronoi(inputs, size.width, size.height, maxTotalPower, 14);
  }, [holdings, maxTotalPower, birthAnchors, speciesMap, size.width, size.height]);

  cellsRef.current = cells;

  // Allocate Retina backing buffer ONLY when viewport size changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (canvas) {
      const dpr = window.devicePixelRatio || 1;
      canvas.width = size.width * dpr;
      canvas.height = size.height * dpr;
    }
    const fCanvas = fireflyCanvasRef.current;
    if (fCanvas) {
      const dpr = window.devicePixelRatio || 1;
      fCanvas.width = size.width * dpr;
      fCanvas.height = size.height * dpr;
    }
    // Half-resolution offscreen lighting mask for fast, soft canopy shade / night darkness
    if (!lightMaskRef.current) {
      lightMaskRef.current = document.createElement("canvas");
    }
    lightMaskRef.current.width = Math.max(1, Math.ceil(size.width * 0.5));
    lightMaskRef.current.height = Math.max(1, Math.ceil(size.height * 0.5));
  }, [size.width, size.height]);

  // Live 60fps atmospheric overlay on the Forest Floor:
  //   - Both Day & Night: Wind-swaying evergreen & leafy tree-bough shadow silhouettes
  //     reaching gently into the clearing's shade boundary (dynamic living forest canopy!).
  //   - Day Mode: Subtle drifting golden sunlight dapple flecks near the clearing edge.
  //   - Night Mode: Animated drifting fireflies illuminating the mushroom clearing.
  // Reads live cells/camera/size via refs so playback & panning NEVER reset the clock.
  useEffect(() => {
    const fCanvas = fireflyCanvasRef.current;
    if (!fCanvas) return;
    const ctx = fCanvas.getContext("2d");
    if (!ctx) return;

    if (isFocusedMode) {
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, sizeRef.current.width, sizeRef.current.height);
      return;
    }

    const isNight = theme === "night";

    // Helper: trace an organic, scalloped deciduous tree-canopy contour around (cx, cy)
    // using multi-octave harmonic lobes + fine leafy frills that sway gently in the wind.
    const traceRuffledCanopyContour = (
      cx: number,
      cy: number,
      baseR: number,
      t: number,
      tierIdx: number,
      windGust: number
    ) => {
      const steps = 200;
      const p1 = tierIdx * 1.7;
      const p2 = tierIdx * 2.9 + 0.8;
      const p3 = tierIdx * 4.3 + 1.5;
      const swayShift = windGust * (0.018 + tierIdx * 0.004);

      for (let i = 0; i <= steps; i++) {
        const theta = (i / steps) * Math.PI * 2;
        const th = theta + swayShift;
        // Macro crown lobes (3–7 main overhanging trees around the clearing)
        const macro =
          Math.sin(th * 3 + p1) * 0.065 +
          Math.cos(th * 5 - p2) * 0.052 +
          Math.sin(th * 7 + p3) * 0.038;
        // Mid-scale branch clusters (11–17 lobes) swaying slightly in the breeze
        const midSway = Math.sin(t * 0.85 + th * 3 + p1) * 0.014;
        const mid =
          Math.sin(th * 11 + p2 + t * 0.16) * 0.026 +
          Math.cos(th * 17 - p1 - t * 0.12) * 0.019 +
          midSway;
        // Fine deciduous leaf scallops & jagged foliage edge (29–47 teeth) fluttering gently
        const fine =
          Math.sin(th * 29 + p3 + t * 0.45) * 0.012 +
          Math.cos(th * 43 - p2 - t * 0.58) * 0.0085 +
          Math.sin(th * 61 + p1 + t * 0.72) * 0.005;

        const r = baseR * (1 + macro + mid + fine);
        const x = cx + Math.cos(theta) * r;
        const y = cy + Math.sin(theta) * r;
        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.closePath();
    };

    // Progressive canopy shade tiers: everything INSIDE tier 0 is 100% illuminated;
    // everything OUTSIDE gets progressively darker across 4 ruffled deciduous contours!
    const canopyTiers = isNight
      ? [
          { offset: 36, fill: "rgba(3, 8, 16, 0.46)" },
          { offset: 105, fill: "rgba(2, 6, 14, 0.34)" },
          { offset: 195, fill: "rgba(2, 5, 12, 0.36)" },
          { offset: 305, fill: "rgba(1, 3, 9, 0.48)" },
        ]
      : [
          { offset: 38, fill: "rgba(8, 22, 13, 0.34)" },
          { offset: 112, fill: "rgba(7, 19, 11, 0.30)" },
          { offset: 205, fill: "rgba(5, 15, 9, 0.34)" },
          { offset: 320, fill: "rgba(4, 11, 7, 0.48)" },
        ];

    // Persistent firefly swarm whose orbits smoothly track growing bubbles (Night Mode)
    const MAX_FLIES = 32;
    const flySeeds = Array.from({ length: MAX_FLIES }, (_, i) => ({
      slot: i,
      radialFrac: 0.22 + ((i * 29) % 88) / 100,
      angle0: (i + 1) * 137.508,
      speed: (i % 2 === 0 ? 1 : -1) * (0.24 + ((i * 17) % 30) * 0.012),
      wobbleFreq: 0.65 + ((i * 13) % 20) * 0.06,
      pulseFreq: 1.05 + ((i * 23) % 25) * 0.08,
      pulsePhase: (i * 1.7) % (Math.PI * 2),
      size: 1.6 + ((i * 7) % 10) * 0.14,
      warm: i % 3 !== 0,
    }));

    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const t = (now - start) * 0.001;
      const dpr = window.devicePixelRatio || 1;
      const curSize = sizeRef.current;
      const curCam = cameraRef.current;
      const activeCells = cellsRef.current.filter((c) => !c.dormant && c.polygon.length >= 3);

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, curSize.width, curSize.height);

      if (activeCells.length > 0) {
        ctx.setTransform(
          dpr * curCam.scale,
          0,
          0,
          dpr * curCam.scale,
          dpr * curCam.x,
          dpr * curCam.y
        );

        // Compute exact bounding-box center & enclosing radius across ALL active bubble polygon
        // vertices so the illuminated canopy opening is perfectly centered over the whole cluster!
        let minBX = Infinity;
        let maxBX = -Infinity;
        let minBY = Infinity;
        let maxBY = -Infinity;
        for (let i = 0; i < activeCells.length; i++) {
          const poly = activeCells[i].polygon;
          for (let k = 0; k < poly.length; k++) {
            const p = poly[k];
            if (p.x < minBX) minBX = p.x;
            if (p.x > maxBX) maxBX = p.x;
            if (p.y < minBY) minBY = p.y;
            if (p.y > maxBY) maxBY = p.y;
          }
        }
        const cx = (minBX + maxBX) * 0.5;
        const cy = (minBY + maxBY) * 0.5;
        let clearingR = 135;
        for (let i = 0; i < activeCells.length; i++) {
          const poly = activeCells[i].polygon;
          for (let k = 0; k < poly.length; k++) {
            const d = Math.hypot(poly[k].x - cx, poly[k].y - cy);
            if (d > clearingR) clearingR = d;
          }
        }
        // Account for inward macro/mid canopy lobe dips (~14%) so shade NEVER clips any bubble edge
        clearingR *= 1.15;

        // World-space bounding rect covering the full viewport (with generous pan/zoom margin)
        const invScale = 1 / Math.max(0.1, curCam.scale);
        const worldLeft = -curCam.x * invScale - 400;
        const worldTop = -curCam.y * invScale - 400;
        const worldW = curSize.width * invScale + 800;
        const worldH = curSize.height * invScale + 800;

        // 1. Progressive wind-swaying ruffled canopy-contour shade layers
        const windGust = Math.sin(t * 0.48) * 0.65 + Math.sin(t * 1.15 + 1.2) * 0.35;

        ctx.save();
        for (let tierIdx = 0; tierIdx < canopyTiers.length; tierIdx++) {
          const tier = canopyTiers[tierIdx];
          const ringR = clearingR + tier.offset;
          ctx.fillStyle = tier.fill;
          ctx.beginPath();
          ctx.rect(worldLeft, worldTop, worldW, worldH);
          traceRuffledCanopyContour(cx, cy, ringR, t, tierIdx, windGust);
          ctx.fill("evenodd");
        }
        ctx.restore();

        // 2. Night Mode: Drifting glowing fireflies sparkling inside the clearing
        if (isNight) {
          const count = Math.min(MAX_FLIES, Math.max(10, activeCells.length * 4));
          for (let i = 0; i < count; i++) {
            const f = flySeeds[i];
            const cell = activeCells[i % activeCells.length];
            const orbitR = Math.max(24, cell.radius) * f.radialFrac;
            const ang = f.angle0 + t * f.speed;
            const radialMod = 1 + Math.sin(t * f.wobbleFreq + f.pulsePhase) * 0.22;
            const x = cell.centroid.x + Math.cos(ang) * orbitR * radialMod;
            const y = cell.centroid.y + Math.sin(ang * 0.85) * orbitR * 0.88 * radialMod;
            const pulse = 0.28 + 0.72 * (0.5 + 0.5 * Math.sin(t * f.pulseFreq + f.pulsePhase));

            const haloR = (10 + f.size * 5) * (0.7 + 0.4 * pulse);
            const halo = ctx.createRadialGradient(x, y, 0.5, x, y, haloR);
            if (f.warm) {
              halo.addColorStop(0, `rgba(255, 245, 165, ${(0.88 * pulse).toFixed(3)})`);
              halo.addColorStop(0.28, `rgba(218, 240, 110, ${(0.34 * pulse).toFixed(3)})`);
              halo.addColorStop(1, "rgba(180, 220, 80, 0)");
            } else {
              halo.addColorStop(0, `rgba(210, 255, 248, ${(0.82 * pulse).toFixed(3)})`);
              halo.addColorStop(0.28, `rgba(120, 235, 225, ${(0.30 * pulse).toFixed(3)})`);
              halo.addColorStop(1, "rgba(90, 210, 210, 0)");
            }
            ctx.fillStyle = halo;
            ctx.beginPath();
            ctx.arc(x, y, haloR, 0, Math.PI * 2);
            ctx.fill();

            ctx.fillStyle = f.warm
              ? `rgba(255, 252, 210, ${(0.95 * pulse).toFixed(3)})`
              : `rgba(235, 255, 252, ${(0.92 * pulse).toFixed(3)})`;
            ctx.beginPath();
            ctx.arc(x, y, f.size * (0.75 + 0.35 * pulse), 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [theme, isFocusedMode]);

  // Wheel zoom anchored to pointer position (non-passive listener so we can preventDefault)
  useEffect(() => {
    const el = containerRef.current;
    if (!el || isFocusedMode) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const zoomFactor = Math.exp(-e.deltaY * 0.0014);

      setCamera((prev) => {
        const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * zoomFactor));
        const ratio = nextScale / prev.scale;
        return {
          scale: nextScale,
          x: pointerX - (pointerX - prev.x) * ratio,
          y: pointerY - (pointerY - prev.y) * ratio,
        };
      });
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [isFocusedMode]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const dpr = window.devicePixelRatio || 1;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.save();
    // Clear full viewport in screen coordinates
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme === "day" ? "#263616" : "#0b1519";
    ctx.fillRect(0, 0, size.width, size.height);

    // Apply pan & zoom camera transform
    ctx.setTransform(
      dpr * camera.scale,
      0,
      0,
      dpr * camera.scale,
      dpr * camera.x,
      dpr * camera.y
    );

    // Draw infinite modular 32-bit mossy woodland floor (horizontal-flip-only)
    drawInfiniteForestFloor(ctx, theme, size.width, size.height, camera);

    const isNight = theme === "night";

    // Dynamic wind-swaying ruffled canopy-contour lighting & progressive shade is rendered live
    // at 60fps on `fireflyCanvasRef`: 100% illuminated inside the scalloped canopy opening,
    // progressively darker across 4 swaying deciduous canopy tiers outside.

    // Warm sunlit clearing boost in Day Mode (or gentle firefly ambient warmth in Night Mode)
    for (const cell of cells) {
      if (cell.dormant || cell.polygon.length < 3) continue;
      const glowR = Math.max(110, cell.radius * 1.65 + 35);
      const lift = ctx.createRadialGradient(
        cell.centroid.x,
        cell.centroid.y,
        4,
        cell.centroid.x,
        cell.centroid.y,
        glowR
      );
      if (isNight) {
        lift.addColorStop(0, "rgba(215, 245, 165, 0.08)");
        lift.addColorStop(0.6, "rgba(140, 220, 195, 0.04)");
        lift.addColorStop(1, "rgba(100, 180, 180, 0)");
      } else {
        lift.addColorStop(0, "rgba(255, 232, 148, 0.22)");
        lift.addColorStop(0.58, "rgba(255, 218, 122, 0.11)");
        lift.addColorStop(1, "rgba(255, 204, 100, 0)");
      }
      ctx.fillStyle = lift;
      ctx.beginPath();
      ctx.arc(cell.centroid.x, cell.centroid.y, glowR, 0, Math.PI * 2);
      ctx.fill();
    }

    for (const cell of cells) {
      if (cell.polygon.length < 3) continue;
      const sp = speciesMap[cell.ticker];
      if (!sp) continue;
      const palette = palettesById[sp.palette_id] ?? defaultPalette;
      const isHovered = hoveredTicker === cell.ticker;

      const innerPoly = insetPolygon(cell.polygon, cell.centroid, 0.75);
      const invZoom = 1 / Math.sqrt(camera.scale);

      ctx.save();
      traceRoundedPolygon(ctx, innerPoly, 9);

      // Sleek soap-bubble radial meniscus fill:
      // translucent center so lush moss shines through, softly glowing toward the smooth rim
      const grad = ctx.createRadialGradient(
        cell.centroid.x,
        cell.centroid.y,
        Math.max(6, cell.radius * 0.12),
        cell.centroid.x,
        cell.centroid.y,
        Math.max(40, cell.radius * 1.06)
      );
      if (cell.dormant) {
        grad.addColorStop(0, "rgba(18, 22, 26, 0.32)");
        grad.addColorStop(1, "rgba(10, 14, 18, 0.14)");
      } else if (isNight) {
        grad.addColorStop(0, `${palette.primary}${isHovered ? "24" : "16"}`);
        grad.addColorStop(0.68, `${palette.primary}${isHovered ? "34" : "22"}`);
        grad.addColorStop(1, `${palette.glow}${isHovered ? "55" : "3c"}`);
      } else {
        grad.addColorStop(0, `${palette.primary}${isHovered ? "18" : "0e"}`);
        grad.addColorStop(0.72, `${palette.primary}${isHovered ? "28" : "18"}`);
        grad.addColorStop(1, `${palette.primary}${isHovered ? "48" : "32"}`);
      }
      ctx.fillStyle = grad;
      ctx.fill();

      // Clean, sleek, softly glowing fuzzy bubble rim
      ctx.lineJoin = "round";
      ctx.lineCap = "round";
      if (!cell.dormant) {
        ctx.lineWidth = (isHovered ? 30 : 22) * invZoom;
        ctx.strokeStyle = `${palette.glow}${isNight ? (isHovered ? "24" : "18") : (isHovered ? "1e" : "14")}`;
        ctx.stroke();

        ctx.lineWidth = (isHovered ? 18 : 13) * invZoom;
        ctx.strokeStyle = `${palette.primary}${isNight ? (isHovered ? "34" : "22") : (isHovered ? "2c" : "1e")}`;
        ctx.stroke();

        ctx.lineWidth = (isHovered ? 9 : 6.5) * invZoom;
        ctx.strokeStyle = `${palette.primary}${isNight ? (isHovered ? "50" : "38") : (isHovered ? "44" : "30")}`;
        ctx.stroke();

        ctx.lineWidth = (isHovered ? 3.5 : 2.6) * invZoom;
        ctx.strokeStyle = isHovered
          ? `${palette.accent}bb`
          : `${palette.primary}${isNight ? "88" : "70"}`;
        ctx.stroke();
      } else {
        ctx.lineWidth = 2.0 * invZoom;
        ctx.strokeStyle = `${palette.primary}44`;
        ctx.stroke();
      }
      ctx.restore();

      // Clip interior along the same sleek bubble contour for sprites / dormant spore ring
      ctx.save();
      traceRoundedPolygon(ctx, innerPoly, 16);
      ctx.clip();

      if (cell.dormant) {
        const ringR = Math.max(16, Math.min(34, cell.radius * 0.42));
        ctx.strokeStyle = `${palette.glow}55`;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([3, 5]);
        ctx.beginPath();
        ctx.arc(cell.centroid.x, cell.centroid.y + 12, ringR, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);

        const dots = 10;
        for (let d = 0; d < dots; d++) {
          const ang = (d / dots) * Math.PI * 2;
          const sx = cell.centroid.x + Math.cos(ang) * ringR;
          const sy = cell.centroid.y + 12 + Math.sin(ang) * ringR;
          ctx.fillStyle = `${palette.accent}88`;
          ctx.beginPath();
          ctx.arc(sx, sy, 1.5, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        const sprites = sampleRankedSprites(
          cell.ticker,
          innerPoly,
          cell.centroid,
          cell.shares,
          cell.radius,
          cell.shares * (cell.referencePrice || 1),
          maxTotalNormalized
        );

        // Sort sprites top-to-bottom so foreground mushrooms naturally overlap background ones
        const sortedSprites = [...sprites].sort((a, b) => a.y - b.y);

        ctx.imageSmoothingEnabled = false;
        for (const placement of sortedSprites) {
          const spriteCanvas = getMushroomSprite(
            sp.morphology,
            palette,
            placement.variant
          );
          const drawSize = Math.max(6, Math.round(78 * placement.scale));
          // Anchor each mushroom's base to the mossy ground so tiny sprouts grow upward organically
          const groundY = placement.y + 28;

          // Ground contact shadow
          ctx.fillStyle = isNight ? "rgba(4, 8, 10, 0.56)" : "rgba(10, 14, 6, 0.46)";
          ctx.beginPath();
          ctx.ellipse(
            placement.x,
            groundY,
            Math.max(2.5, drawSize * 0.29),
            Math.max(1.2, drawSize * 0.11),
            0,
            0,
            Math.PI * 2
          );
          ctx.fill();

          // Bioluminescent aura halo behind mushrooms in Night Mode
          if (isNight) {
            const auraR = Math.max(10, drawSize * 0.72);
            const auraY = groundY - drawSize * 0.46;
            const aura = ctx.createRadialGradient(
              placement.x,
              auraY,
              2,
              placement.x,
              auraY,
              auraR
            );
            aura.addColorStop(0, `${palette.glow}54`);
            aura.addColorStop(0.48, `${palette.primary}28`);
            aura.addColorStop(1, `${palette.glow}00`);
            ctx.fillStyle = aura;
            ctx.beginPath();
            ctx.arc(placement.x, auraY, auraR, 0, Math.PI * 2);
            ctx.fill();
          }

          if (placement.flipX || placement.tiltRad !== 0) {
            ctx.save();
            ctx.translate(Math.round(placement.x), Math.round(groundY));
            if (placement.tiltRad !== 0) {
              ctx.rotate(placement.tiltRad);
            }
            if (placement.flipX) {
              ctx.scale(-1, 1);
            }
            ctx.drawImage(
              spriteCanvas,
              Math.round(-drawSize / 2),
              Math.round(-drawSize * 0.9),
              drawSize,
              drawSize
            );
            ctx.restore();
          } else {
            ctx.drawImage(
              spriteCanvas,
              Math.round(placement.x - drawSize / 2),
              Math.round(groundY - drawSize * 0.9),
              drawSize,
              drawSize
            );
          }
        }
      }

      ctx.restore();
    }

    // Dedicated Top-Layer Pass: Frosted dark label pills rendered ABOVE all bubbles & mushrooms
    // so no neighboring bubble can EVER clip another holding's label (hovered pill drawn very last!).
    const totalNormWeight = cells.reduce(
      (sum, c) => sum + (c.dormant ? 0 : c.shares * (c.referencePrice || 1)),
      0
    );
    const labelOrder = [...cells].sort((a, b) =>
      a.ticker === hoveredTicker ? 1 : b.ticker === hoveredTicker ? -1 : 0
    );

    for (const cell of labelOrder) {
      if (cell.polygon.length < 3) continue;
      const sp = speciesMap[cell.ticker];
      if (!sp) continue;
      const palette = palettesById[sp.palette_id] ?? defaultPalette;
      const isHovered = hoveredTicker === cell.ticker;

      const weightPct =
        !cell.dormant && totalNormWeight > 0
          ? ((cell.shares * (cell.referencePrice || 1)) / totalNormWeight) * 100
          : 0;
      const pctStr = weightPct >= 1 ? `${Math.round(weightPct)}%` : "<1%";

      // Use a crisp compact pill for smaller bubbles (expanding to full share count on hover!)
      const isCompact = !isHovered && cell.radius < 68;
      const pillText = cell.dormant
        ? `${cell.ticker} · 0`
        : isCompact
          ? `${cell.ticker} · ${pctStr}`
          : `${cell.ticker}  ·  ${cell.shares.toLocaleString(undefined, { maximumFractionDigits: 2 })} sh  ·  ${pctStr}`;

      ctx.save();
      ctx.font = `600 ${cell.radius > 105 ? 13 : 11.5}px "Inter", system-ui, sans-serif`;
      const textW = ctx.measureText(pillText).width;
      const pillW = textW + 24;
      const pillH = cell.radius > 105 ? 26 : 22;
      const px = cell.centroid.x - pillW / 2;
      const py = cell.centroid.y - pillH / 2;
      const r = pillH / 2;

      ctx.beginPath();
      ctx.roundRect(px, py, pillW, pillH, r);
      ctx.fillStyle = isNight
        ? isHovered
          ? "rgba(12, 18, 28, 0.94)"
          : "rgba(10, 15, 22, 0.82)"
        : isHovered
          ? "rgba(22, 24, 16, 0.94)"
          : "rgba(18, 20, 14, 0.80)";
      ctx.fill();
      ctx.lineWidth = 1 / Math.sqrt(camera.scale);
      ctx.strokeStyle = isNight
        ? `${palette.glow}${isHovered ? "dd" : "80"}`
        : `${palette.primary}${isHovered ? "dd" : "88"}`;
      ctx.stroke();

      // Species dot
      ctx.fillStyle = isNight ? palette.glow : palette.primary;
      ctx.beginPath();
      ctx.arc(px + 10, cell.centroid.y, 3.0, 0, Math.PI * 2);
      ctx.fill();

      ctx.textAlign = "left";
      ctx.textBaseline = "middle";
      ctx.fillStyle = cell.dormant ? "rgba(220, 228, 240, 0.65)" : "#f5f4ec";
      ctx.fillText(pillText, px + 17, cell.centroid.y + 0.5);
      ctx.restore();
    }

    ctx.restore();
  }, [
    cells,
    maxTotalNormalized,
    speciesMap,
    palettesById,
    defaultPalette,
    hoveredTicker,
    size,
    camera,
    spriteVersion,
    tileVersion,
    theme,
  ]);

  const hitTestWorld = (clientX: number, clientY: number): string | null => {
    const el = containerRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const wx = (clientX - rect.left - camera.x) / camera.scale;
    const wy = (clientY - rect.top - camera.y) / camera.scale;
    for (const cell of cells) {
      if (cell.polygon.length >= 3 && pointInPolygon({ x: wx, y: wy }, cell.polygon)) {
        return cell.ticker;
      }
    }
    return null;
  };

  const zoomAtCenter = (factor: number) => {
    const cx = size.width * 0.5;
    const cy = size.height * 0.5;
    setCamera((prev) => {
      const nextScale = Math.max(MIN_SCALE, Math.min(MAX_SCALE, prev.scale * factor));
      const ratio = nextScale / prev.scale;
      return {
        scale: nextScale,
        x: cx - (cx - prev.x) * ratio,
        y: cy - (cy - prev.y) * ratio,
      };
    });
  };

  const resetCamera = () => setCamera({ x: 0, y: 0, scale: 1 });
  const isTransformed =
    Math.abs(camera.x) > 1 || Math.abs(camera.y) > 1 || Math.abs(camera.scale - 1) > 0.01;

  return (
    <div
      ref={containerRef}
      className={`forest-floor-stage ${isFocusedMode ? "forest-floor-stage--hidden" : ""} ${isDragging ? "forest-floor-stage--dragging" : ""}`}
      aria-hidden={isFocusedMode}
      onPointerDown={(e) => {
        // Ignore clicks on map control buttons
        if ((e.target as HTMLElement).closest(".map-controls")) return;
        if (e.button !== 0) return;
        e.currentTarget.setPointerCapture(e.pointerId);
        dragRef.current = {
          active: true,
          moved: false,
          pointerId: e.pointerId,
          startClientX: e.clientX,
          startClientY: e.clientY,
          startCamX: camera.x,
          startCamY: camera.y,
        };
      }}
      onPointerMove={(e) => {
        if (dragRef.current.active) {
          const dx = e.clientX - dragRef.current.startClientX;
          const dy = e.clientY - dragRef.current.startClientY;
          if (!dragRef.current.moved && Math.hypot(dx, dy) > 5) {
            dragRef.current.moved = true;
            setIsDragging(true);
            setHoveredTicker(null);
          }
          if (dragRef.current.moved) {
            setCamera((prev) => ({
              ...prev,
              x: dragRef.current.startCamX + dx,
              y: dragRef.current.startCamY + dy,
            }));
          }
        } else {
          const hit = hitTestWorld(e.clientX, e.clientY);
          setHoveredTicker((prev) => (prev === hit ? prev : hit));
        }
      }}
      onPointerUp={(e) => {
        if (!dragRef.current.active) return;
        const wasDrag = dragRef.current.moved;
        dragRef.current.active = false;
        dragRef.current.moved = false;
        setIsDragging(false);

        if (!wasDrag) {
          const hit = hitTestWorld(e.clientX, e.clientY);
          if (hit) onSelectTicker(hit);
        }
      }}
      onPointerCancel={() => {
        dragRef.current.active = false;
        dragRef.current.moved = false;
        setIsDragging(false);
      }}
      onPointerLeave={() => {
        if (!dragRef.current.active) setHoveredTicker(null);
      }}
    >
      <canvas ref={canvasRef} className="forest-floor-canvas" />
      <canvas ref={fireflyCanvasRef} className="forest-floor-fireflies" aria-hidden="true" />

      {/* Keyboard-accessible SVG overlay synced to pan/zoom camera */}
      <svg
        className="forest-floor-hitlayer"
        viewBox={`0 0 ${size.width} ${size.height}`}
        preserveAspectRatio="none"
      >
        <g transform={`translate(${camera.x} ${camera.y}) scale(${camera.scale})`}>
          {cells.map((cell) => {
            if (cell.polygon.length < 3) return null;
            const pts = cell.polygon.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" ");
            const sp = speciesMap[cell.ticker];
            return (
              <polygon
                key={cell.ticker}
                points={pts}
                className="voronoi-hit-poly"
                tabIndex={isFocusedMode ? -1 : 0}
                role="button"
                aria-label={`Inspect ${cell.ticker} (${sp?.display_name ?? cell.ticker}), ${cell.shares.toFixed(2)} shares`}
                onKeyDown={(e) => {
                  if (e.key === "Enter" || e.key === " ") {
                    e.preventDefault();
                    onSelectTicker(cell.ticker);
                  }
                }}
              />
            );
          })}
        </g>
      </svg>

      {/* Bottom-left pan/zoom controls */}
      <div className="map-controls" aria-label="Forest Floor zoom and reset controls">
        <button
          type="button"
          className="map-ctrl-btn"
          aria-label="Zoom in"
          title="Zoom in"
          onClick={() => zoomAtCenter(1.25)}
        >
          <Plus size={15} />
        </button>
        <button
          type="button"
          className="map-ctrl-btn"
          aria-label="Zoom out"
          title="Zoom out"
          onClick={() => zoomAtCenter(0.8)}
        >
          <Minus size={15} />
        </button>
        <button
          type="button"
          className={`map-ctrl-btn ${isTransformed ? "map-ctrl-btn--highlight" : ""}`}
          aria-label="Reset map view"
          title="Reset pan & zoom"
          onClick={resetCamera}
          disabled={!isTransformed}
        >
          <Maximize2 size={14} />
        </button>
        <span className="map-zoom-readout">{Math.round(camera.scale * 100)}%</span>
      </div>
    </div>
  );
};
