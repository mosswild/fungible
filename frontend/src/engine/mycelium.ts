import { hashString, mulberry32 } from "./poisson";
import type { HoldingHistoryPoint, Palette } from "../types/substrate";

export interface MyceliumSegment {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  thickness: number;
  birthProgress: number;
  growDuration: number;
  isTaproot: boolean;
  parentSegIdx: number;
  nodeId?: string;
}

export interface StratumBand {
  id: string;
  label: string;
  sublabel?: string;
  yStart: number;
  yEnd: number;
  clickable: boolean;
}

export interface PurchaseNode {
  id: string;
  x: number;
  y: number;
  date: string;
  label?: string;
  delta: number;
  shares: number;
  birthProgress: number;
}

export interface MyceliumNetwork {
  segments: MyceliumSegment[];
  nodes: PurchaseNode[];
  yearBands: StratumBand[];
  totalHeight: number;
  isYtd: boolean;
  latestDateY: number;
}

export type YearGranularity = "quarters" | "months";

export type BranchingStyle = "hierarchy" | "organic" | "spine" | "strata";

export const BRANCHING_STYLE_OPTIONS: { id: BranchingStyle; label: string; description: string }[] = [
  {
    id: "hierarchy",
    label: "Hierarchy",
    description: "Multi-scale botanical tree: Year → Quarter limbs → individual purchase twigs",
  },
  {
    id: "organic",
    label: "Organic",
    description: "Gnarled lateral tree-root network with collision-avoiding runner & side-root forks",
  },
  {
    id: "spine",
    label: "Spine",
    description: "Lateral runner per segment with alternating up/down purchase offshoots",
  },
  {
    id: "strata",
    label: "Strata",
    description: "Direct horizontal taproot lateral roots at exact Y = date",
  },
];

interface TrailPoint {
  x: number;
  y: number;
  segIdx: number;
}

class SegmentSpatialGrid {
  private cellSize: number;
  private buckets = new Map<string, number[]>();

  constructor(cellSize: number) {
    this.cellSize = cellSize;
  }

  private key(cx: number, cy: number): string {
    return `${cx},${cy}`;
  }

  insert(segIdx: number, x0: number, y0: number, x1: number, y1: number): void {
    const minX = Math.floor(Math.min(x0, x1) / this.cellSize);
    const maxX = Math.floor(Math.max(x0, x1) / this.cellSize);
    const minY = Math.floor(Math.min(y0, y1) / this.cellSize);
    const maxY = Math.floor(Math.max(y0, y1) / this.cellSize);
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        const k = this.key(cx, cy);
        let list = this.buckets.get(k);
        if (!list) {
          list = [];
          this.buckets.set(k, list);
        }
        list.push(segIdx);
      }
    }
  }

  query(x0: number, y0: number, x1: number, y1: number, pad: number): number[] {
    const minX = Math.floor((Math.min(x0, x1) - pad) / this.cellSize);
    const maxX = Math.floor((Math.max(x0, x1) + pad) / this.cellSize);
    const minY = Math.floor((Math.min(y0, y1) - pad) / this.cellSize);
    const maxY = Math.floor((Math.max(y0, y1) + pad) / this.cellSize);
    const seen = new Set<number>();
    const out: number[] = [];
    for (let cx = minX; cx <= maxX; cx++) {
      for (let cy = minY; cy <= maxY; cy++) {
        const list = this.buckets.get(this.key(cx, cy));
        if (!list) continue;
        for (let i = 0; i < list.length; i++) {
          const id = list[i];
          if (!seen.has(id)) {
            seen.add(id);
            out.push(id);
          }
        }
      }
    }
    return out;
  }
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const ccw = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (ry - py) * (qx - px) > (qy - py) * (rx - px);
  return (
    ccw(ax, ay, cx, cy, dx, dy) !== ccw(bx, by, cx, cy, dx, dy) &&
    ccw(ax, ay, bx, by, cx, cy) !== ccw(ax, ay, bx, by, dx, dy)
  );
}

function pointToSegmentDist(
  px: number,
  py: number,
  ax: number,
  ay: number,
  bx: number,
  by: number
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / lenSq));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function wrapAngleDiff(target: number, current: number): number {
  return Math.atan2(Math.sin(target - current), Math.cos(target - current));
}

const MONTH_LABELS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

function parseIsoMs(iso: string): number {
  const [y, m, d] = iso.split("-").map(Number);
  return Date.UTC(y || 2020, (m || 1) - 1, d || 1);
}

function fractionOfYear(iso: string): number {
  const yr = Number(iso.slice(0, 4)) || 2020;
  const start = Date.UTC(yr, 0, 1);
  const end = Date.UTC(yr + 1, 0, 1);
  const cur = parseIsoMs(iso);
  return Math.max(0, Math.min(1, (cur - start) / (end - start)));
}

function quarterOfDate(iso: string): string {
  const month = Number(iso.slice(5, 7)) || 1;
  if (month <= 3) return "Q1";
  if (month <= 6) return "Q2";
  if (month <= 9) return "Q3";
  return "Q4";
}

function monthOfDate(iso: string): string {
  const month = Math.max(1, Math.min(12, Number(iso.slice(5, 7)) || 1));
  return MONTH_LABELS[month - 1];
}

/**
 * Right-Growing Non-Crossing Plot-First Organic Mycelium Engine:
 *
 * - Taproot descends along the left edge as pure chronological time (stopping at exact YTD date).
 * - First purchase in each stratum branches directly off the taproot at exact `eventY`.
 * - Subsequent purchases pick a random attachment point across previous branches in that stratum,
 *   flip a coin for up/down direction, plot the purchase node at exact `eventY` and its target
 *   tip at `nodeX + deltaX` (proportional to shares bought), and steer organically toward the
 *   target while strictly avoiding all previous tendrils (ZERO crossings).
 * - Finally, uniformly normalizes horizontal reach so the widest stratum fills ~92% of the cutaway.
 */
export function buildFullMyceliumNetwork(
  ticker: string,
  history: HoldingHistoryPoint[],
  width: number,
  height: number,
  rootAnchorsX: number[],
  focusedYear: string | null = null,
  yearGranularity: YearGranularity = "quarters",
  branchingStyle: BranchingStyle = "hierarchy"
): MyceliumNetwork {
  if (history.length < 2 || width <= 0 || height <= 0) {
    return { segments: [], nodes: [], yearBands: [], totalHeight: height, isYtd: false, latestDateY: 0 };
  }

  const topPad = 4;
  const usableHeight = Math.max(80, height - topPad - 16);

  const scopedHistory = focusedYear
    ? history.filter((h) => h.date.slice(0, 4) === focusedYear)
    : history;

  if (scopedHistory.length === 0) {
    return { segments: [], nodes: [], yearBands: [], totalHeight: height, isYtd: false, latestDateY: 0 };
  }

  const firstYear = Number(scopedHistory[0].date.slice(0, 4));
  const lastYear = Number(scopedHistory[scopedHistory.length - 1].date.slice(0, 4));
  const latestOverallYear = Number(history[history.length - 1].date.slice(0, 4));
  const isYtd = focusedYear !== null && Number(focusedYear) === latestOverallYear;

  const yearBands: StratumBand[] = [];
  const bandByKey = new Map<string, { yStart: number; yEnd: number }>();
  let dateToY: (iso: string) => number;
  let dateToBandKey: (iso: string) => string;

  if (focusedYear) {
    if (yearGranularity === "months") {
      MONTH_LABELS.forEach((mLabel, idx) => {
        const yStart = topPad + (idx / 12) * usableHeight;
        const yEnd = topPad + ((idx + 1) / 12) * usableHeight;
        yearBands.push({ id: mLabel, label: mLabel, yStart, yEnd, clickable: false });
        bandByKey.set(mLabel, { yStart, yEnd });
      });
      dateToBandKey = monthOfDate;
    } else {
      const quarters = [
        { id: "Q1", sub: "Jan–Mar" },
        { id: "Q2", sub: "Apr–Jun" },
        { id: "Q3", sub: "Jul–Sep" },
        { id: "Q4", sub: "Oct–Dec" },
      ];
      quarters.forEach((q, idx) => {
        const yStart = topPad + (idx / 4) * usableHeight;
        const yEnd = topPad + ((idx + 1) / 4) * usableHeight;
        yearBands.push({ id: q.id, label: q.id, sublabel: q.sub, yStart, yEnd, clickable: false });
        bandByKey.set(q.id, { yStart, yEnd });
      });
      dateToBandKey = quarterOfDate;
    }
    dateToY = (iso: string) => topPad + fractionOfYear(iso) * usableHeight;
  } else {
    const totalYears = Math.max(1, lastYear - firstYear + 1);
    for (let yr = firstYear; yr <= lastYear; yr++) {
      const idx = yr - firstYear;
      const yStart = topPad + (idx / totalYears) * usableHeight;
      const yEnd = topPad + ((idx + 1) / totalYears) * usableHeight;
      const key = String(yr);
      yearBands.push({
        id: key,
        label: key,
        sublabel: yr === latestOverallYear ? "YTD" : undefined,
        yStart,
        yEnd,
        clickable: true,
      });
      bandByKey.set(key, { yStart, yEnd });
    }
    dateToY = (iso: string) => {
      const yr = Number(iso.slice(0, 4));
      const frac = fractionOfYear(iso);
      const norm = (yr - firstYear + frac) / totalYears;
      return topPad + Math.max(0, Math.min(1, norm)) * usableHeight;
    };
    dateToBandKey = (iso: string) => iso.slice(0, 4);
  }

  const rand = mulberry32(
    hashString(
      `substrate::${branchingStyle}::${ticker}::${focusedYear ?? "ALL"}::${yearGranularity}`
    )
  );

  const originX = rootAnchorsX.length > 0 ? rootAnchorsX[0] : Math.max(24, width * 0.05);
  const rightMargin = 20;
  const maxGrowWidth = Math.max(100, width - originX - rightMargin);

  const segments: MyceliumSegment[] = [];
  const nodes: PurchaseNode[] = [];
  const phase = rand() * Math.PI * 2;

  const pushSegment = (seg: MyceliumSegment): number => {
    const idx = segments.length;
    segments.push(seg);
    return idx;
  };

  // 1. Build the Left-Edge Taproot (pure chronological time, stopping at exact YTD date)
  const totalSpan = Math.max(1, scopedHistory.length - 1);
  const stepProg = 1 / totalSpan;
  const taprootPoints: { x: number; y: number; progress: number; segIdx: number }[] = [];

  let prevTapX = originX;
  let prevTapY = topPad;
  let prevTapSegIdx = -1;

  for (let i = 0; i < scopedHistory.length; i++) {
    const p = i / totalSpan;
    const y = dateToY(scopedHistory[i].date);
    const yNorm = (y - topPad) / usableHeight;
    const x =
      originX +
      Math.sin(yNorm * Math.PI * 2.6 + phase) * 5.0 +
      Math.cos(yNorm * Math.PI * 5.8 + phase * 1.4) * 1.8;

    let segIdx = prevTapSegIdx;
    if (i === 0 && y > topPad + 2) {
      segIdx = pushSegment({
        x0: prevTapX,
        y0: prevTapY,
        x1: x,
        y1: y,
        thickness: 3.0,
        birthProgress: 0,
        growDuration: stepProg * 0.8,
        isTaproot: true,
        parentSegIdx: -1,
      });
    } else if (i > 0) {
      const prev = taprootPoints[i - 1];
      segIdx = pushSegment({
        x0: prev.x,
        y0: prev.y,
        x1: x,
        y1: y,
        thickness: 3.0 - p * 0.9,
        birthProgress: prev.progress,
        growDuration: stepProg * 1.15,
        isTaproot: true,
        parentSegIdx: prev.segIdx,
      });
    }

    taprootPoints.push({ x, y, progress: p, segIdx });
    prevTapX = x;
    prevTapY = y;
    prevTapSegIdx = segIdx;
  }

  const latestDateY = taprootPoints[taprootPoints.length - 1]?.y ?? topPad;

  // 2. Collect purchase events grouped by stratum band
  const positiveDeltas = history.map((h) => h.delta).filter((d) => d > 0.0001);
  const maxDelta = Math.max(1, ...positiveDeltas);

  interface PurchaseEvent {
    idx: number;
    date: string;
    delta: number;
    shares: number;
    eventProg: number;
    tapX: number;
    tapY: number;
    tapSegIdx: number;
    bandKey: string;
  }

  const eventsByBand = new Map<string, PurchaseEvent[]>();
  for (let i = 0; i < scopedHistory.length; i++) {
    const delta = scopedHistory[i].delta;
    if (delta <= 0.0001) continue;
    const bandKey = dateToBandKey(scopedHistory[i].date);
    const tapPt = taprootPoints[i];
    const ev: PurchaseEvent = {
      idx: i,
      date: scopedHistory[i].date,
      delta,
      shares: scopedHistory[i].shares,
      eventProg: i / totalSpan,
      tapX: tapPt.x,
      tapY: tapPt.y,
      tapSegIdx: tapPt.segIdx,
      bandKey,
    };
    let list = eventsByBand.get(bandKey);
    if (!list) {
      list = [];
      eventsByBand.set(bandKey, list);
    }
    list.push(ev);
  }

  const sampleTaprootAtY = (targetY: number): { x: number; segIdx: number; progress: number } => {
    if (taprootPoints.length === 0) return { x: originX, segIdx: -1, progress: 0 };
    if (targetY <= taprootPoints[0].y) {
      return {
        x: taprootPoints[0].x,
        segIdx: taprootPoints[0].segIdx,
        progress: taprootPoints[0].progress,
      };
    }
    for (let k = 1; k < taprootPoints.length; k++) {
      const a = taprootPoints[k - 1];
      const b = taprootPoints[k];
      if (targetY <= b.y || k === taprootPoints.length - 1) {
        const dy = b.y - a.y;
        const frac = dy > 1e-4 ? Math.max(0, Math.min(1, (targetY - a.y) / dy)) : 1;
        return {
          x: a.x + (b.x - a.x) * frac,
          segIdx: b.segIdx,
          progress: a.progress + (b.progress - a.progress) * frac,
        };
      }
    }
    const last = taprootPoints[taprootPoints.length - 1];
    return { x: last.x, segIdx: last.segIdx, progress: last.progress };
  };

  /**
   * Helper: emit an organic curved root polyline from (x0, y0) through points,
   * tagging every segment with optional `nodeId`.
   */
  const emitPolyline = (
    pts: { x: number; y: number }[],
    parentSegIdx: number,
    baseThickness: number,
    tipTaper: number,
    startProg: number,
    durationProg: number,
    nodeId?: string
  ): number => {
    let curParent = parentSegIdx;
    const n = pts.length - 1;
    if (n <= 0) return curParent;
    // Ensure final-day purchases still have room to finish growing cleanly by progress = 1.0
    const safeStart = Math.max(0, Math.min(0.985, startProg));
    const safeDur = Math.max(0.004, Math.min(durationProg, 0.996 - safeStart));
    for (let s = 1; s <= n; s++) {
      const t = s / n;
      const segBirth = safeStart + ((s - 1) / n) * safeDur * 0.72;
      const segDur = Math.max(0.003, Math.min((safeDur / n) * 1.4, 0.998 - segBirth));
      const thick = Math.max(0.55, baseThickness * (1 - t * tipTaper));
      curParent = pushSegment({
        x0: pts[s - 1].x,
        y0: pts[s - 1].y,
        x1: pts[s].x,
        y1: pts[s].y,
        thickness: thick,
        birthProgress: segBirth,
        growDuration: segDur,
        isTaproot: false,
        parentSegIdx: curParent,
        nodeId,
      });
    }
    return curParent;
  };

  // =========================================================================
  // STYLE 1 — "spine": Main Lateral Runner + Alternating Up/Down Offshoots
  // =========================================================================
  if (branchingStyle === "spine") {
    if (!focusedYear) {
      // ALL-YEARS VIEW:
      // Uniform-length main lateral spine per year spanning 12 evenly aligned Month slots (Jan–Dec).
      // Each month with purchases sprouts an alternating up/down secondary root whose length
      // and weight scale strictly with that month's total shares purchased.
      interface MonthAgg {
        yr: string;
        monthIdx: number; // 0..11
        count: number;
        totalDelta: number;
        endShares: number;
        lastDate: string;
        firstProg: number;
        lastProg: number;
      }

      const monthsByYear = new Map<string, MonthAgg[]>();

      for (const band of yearBands) {
        const events = eventsByBand.get(band.id);
        if (!events || events.length === 0) continue;
        const mMap = new Map<number, MonthAgg>();
        for (const ev of events) {
          const mIdx = Math.max(0, Math.min(11, (Number(ev.date.slice(5, 7)) || 1) - 1));
          let agg = mMap.get(mIdx);
          if (!agg) {
            agg = {
              yr: band.id,
              monthIdx: mIdx,
              count: 0,
              totalDelta: 0,
              endShares: ev.shares,
              lastDate: ev.date,
              firstProg: ev.eventProg,
              lastProg: ev.eventProg,
            };
            mMap.set(mIdx, agg);
          }
          agg.count += 1;
          agg.totalDelta += ev.delta;
          agg.endShares = ev.shares;
          agg.lastDate = ev.date;
          agg.lastProg = ev.eventProg;
        }
        const mList = Array.from(mMap.values()).sort((a, b) => a.monthIdx - b.monthIdx);
        monthsByYear.set(band.id, mList);
      }

      // Robust 92nd-percentile log normalization so a single huge initial deposit
      // doesn't crush all normal monthly purchases into tiny stubs!
      const allMonthDeltas: number[] = [];
      for (const mList of monthsByYear.values()) {
        for (const m of mList) allMonthDeltas.push(m.totalDelta);
      }
      allMonthDeltas.sort((a, b) => a - b);
      const p92Delta = Math.max(
        0.5,
        allMonthDeltas[Math.min(allMonthDeltas.length - 1, Math.floor(allMonthDeltas.length * 0.92))] ?? 1
      );
      const minMonthDelta = allMonthDeltas[0] ?? 0;
      const logMin = Math.log1p(minMonthDelta);
      const logRef = Math.max(logMin + 0.2, Math.log1p(p92Delta));
      const normMonthRatio = (delta: number): number => {
        const raw = (Math.log1p(delta) - logMin) / (logRef - logMin);
        return Math.max(0.14, Math.min(1.12, 0.14 + Math.max(0, raw) * 0.86));
      };

      // Compute uniform horizontal ruler shared by every year's 12 months
      const uniformRightX = originX + maxGrowWidth * 0.92;

      for (const band of yearBands) {
        const mList = monthsByYear.get(band.id);
        if (!mList || mList.length === 0) continue;

        const bandMinY = band.yStart + 4;
        const bandMaxY = Math.max(bandMinY + 12, band.yEnd - 4);
        const bandH = bandMaxY - bandMinY;
        const spineMidY = bandMinY + bandH * 0.5;
        // Attach to the taproot near the top of the year band (so the taproot reaches it in Jan!)
        // and curve smoothly downward into `spineMidY` as a natural root shoulder.
        const tapAttachY = Math.min(spineMidY, band.yStart + Math.min(8, bandH * 0.16));
        const tapAttach = sampleTaprootAtY(tapAttachY);
        const spineStartX = tapAttach.x;
        const spineSpanW = Math.max(120, uniformRightX - spineStartX);

        // Determine year's chronological progress span (full year vs YTD)
        const yrNum = Number(band.id);
        const isCurrentYtdBand = yrNum === latestOverallYear;
        const lastHistInYear = scopedHistory.filter((h) => h.date.slice(0, 4) === band.id);
        const yrFirstIdx = scopedHistory.findIndex((h) => h.date.slice(0, 4) === band.id);
        const yrLastIdx =
          yrFirstIdx >= 0 ? yrFirstIdx + Math.max(0, lastHistInYear.length - 1) : 0;
        // Strictly wait until the taproot tip reaches `tapAttachY` before growing the primary spine!
        const spineStartProg = Math.max(
          tapAttach.progress,
          Math.min(mList[0].firstProg, yrFirstIdx >= 0 ? yrFirstIdx / totalSpan : 0)
        );
        const spineEndProg = Math.max(
          spineStartProg + stepProg * 2,
          mList[mList.length - 1].lastProg,
          yrLastIdx / totalSpan
        );
        const spineDur = Math.max(stepProg * 2, spineEndProg - spineStartProg);

        // All completed years reach the exact same full length (uniformRightX);
        // the active YTD year reaches its latest month on the same 12-month ruler.
        const maxMonthSlot = isCurrentYtdBand
          ? Math.max(
              mList[mList.length - 1].monthIdx,
              Math.max(0, Math.min(11, (Number(scopedHistory[scopedHistory.length - 1].date.slice(5, 7)) || 1) - 1))
            )
          : 11;

        const monthXAt = (mIdx: number): number =>
          spineStartX + (0.06 + (mIdx / 11) * 0.90) * spineSpanW;

        const spineEndX = isCurrentYtdBand
          ? monthXAt(maxMonthSlot) + Math.min(18, spineSpanW * 0.03)
          : uniformRightX;

        const spineWaveAmp = Math.min(bandH * 0.08, 6.0);
        const spineWaveFreq = 1.6 + rand() * 1.1;
        const spineWavePhase = rand() * Math.PI * 2;
        const spineYAtX = (x: number): number => {
          const u = Math.max(0, Math.min(1, (x - spineStartX) / Math.max(1, spineSpanW)));
          // Smooth S-curve shoulder from `tapAttachY` down into `spineMidY` over the first 6% of width
          const shoulderT = Math.min(1, u / 0.06);
          const baseY =
            tapAttachY + (spineMidY - tapAttachY) * (0.5 - 0.5 * Math.cos(shoulderT * Math.PI));
          return (
            baseY +
            Math.sin(u * Math.PI * spineWaveFreq + spineWavePhase) *
              spineWaveAmp *
              Math.min(1, Math.max(0, (u - 0.04) * 5))
          );
        };

        // Draw the uniform main lateral spine
        const spineSteps = Math.max(16, Math.min(48, Math.round((spineEndX - spineStartX) / 14)));
        const spinePts: { x: number; y: number }[] = [];
        for (let s = 0; s <= spineSteps; s++) {
          const u = s / spineSteps;
          const x = spineStartX + (spineEndX - spineStartX) * u;
          spinePts.push({ x, y: spineYAtX(x) });
        }
        const spineParent = emitPolyline(
          spinePts,
          tapAttach.segIdx,
          2.0,
          0.38,
          spineStartProg,
          spineDur
        );

        // Horizontal spacing between two consecutive months on the SAME side (mIdx and mIdx + 2)
        const sameSideGapX = (0.90 * spineSpanW * 2) / 11;

        // Sprout lush, varied alternating Up / Down secondary root clusters for each month
        for (const m of mList) {
          const nodeX = monthXAt(m.monthIdx);
          const nodeY = spineYAtX(nodeX);
          const dir = m.monthIdx % 2 === 0 ? -1 : 1; // Jan up, Feb down, Mar up, ...
          const availY =
            dir < 0 ? Math.max(8, nodeY - bandMinY - 2) : Math.max(8, bandMaxY - nodeY - 2);

          // Robust normalized share ratio in [0.14..1.12]
          const ratio = normMonthRatio(m.totalDelta);
          const clampedRatio = Math.min(1, ratio);
          const targetVert = Math.max(7, Math.min(availY * 0.96, 6 + clampedRatio * (availY * 0.90)));
          // Use up to ~82% of the wide same-side horizontal pocket so branches sweep gracefully!
          const maxFwdX = Math.min(
            sameSideGapX * 0.84,
            Math.max(14, sameSideGapX * (0.14 + ratio * 0.62))
          );
          const baseThick = 0.85 + clampedRatio * 2.55;
          const branchDur = Math.max(
            stepProg * 1.8,
            Math.min(0.08, m.lastProg - m.firstProg + stepProg * 1.5)
          );
          const monthSpineFrac = Math.max(
            0,
            Math.min(1, (nodeX - spineStartX) / Math.max(1, spineEndX - spineStartX))
          );
          const monthBirthProg = Math.max(
            m.firstProg,
            spineStartProg + monthSpineFrac * spineDur * 0.72
          );
          const nodeId = `${m.yr}-M${m.monthIdx + 1}`;

          // 3 distinct organic root curve shapes so adjacent months never look like cloned ticks
          const shape = Math.floor(rand() * 3);
          const steps = Math.max(8, Math.min(18, Math.round((targetVert + maxFwdX) / 6)));
          const wavePhase = rand() * Math.PI * 2;
          const waveFreq = 1.4 + rand() * 1.6;
          const waveAmpY = Math.min(availY * 0.16, 1.5 + clampedRatio * 3.5);
          const pts: { x: number; y: number }[] = [{ x: nodeX, y: nodeY }];

          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            let vertProf: number;
            let horizProf: number;
            if (shape === 0) {
              // Sweeping fern arch: rises early, then glides long & low across its pocket
              vertProf = Math.pow(t, 0.45);
              horizProf = Math.pow(t, 1.08);
            } else if (shape === 1) {
              // Undulating S-runner: smooth S-curve outward with gentle vertical wave
              vertProf = 0.5 - 0.5 * Math.cos(t * Math.PI);
              horizProf = t;
            } else {
              // Hooked creeping root: extends forward then lifts boldly toward pocket edge
              vertProf = Math.pow(t, 0.85);
              horizProf = Math.pow(t, 0.82);
            }

            const yWave = Math.sin(t * Math.PI * waveFreq + wavePhase) * waveAmpY * Math.sin(t * Math.PI);
            const dx = maxFwdX * horizProf;
            const dy = dir * targetVert * vertProf + yWave;

            const clampedX = Math.max(
              nodeX - sameSideGapX * 0.08,
              Math.min(originX + maxGrowWidth * 0.95, Math.min(nodeX + sameSideGapX * 0.86, nodeX + dx))
            );
            const clampedY = Math.max(bandMinY, Math.min(bandMaxY, nodeY + dy));
            pts.push({ x: clampedX, y: clampedY });
          }

          const secParent = emitPolyline(pts, spineParent, baseThick, 0.54, monthBirthProg, branchDur, nodeId);

          // Sprout 1–2 delicate tertiary sub-rootlets off medium & larger monthly branches!
          const subCount = ratio > 0.72 ? 2 : ratio > 0.36 ? 1 : 0;
          for (let sub = 0; sub < subCount; sub++) {
            const attachFrac = sub === 0 ? 0.36 + rand() * 0.16 : 0.64 + rand() * 0.14;
            const pIdx = Math.max(1, Math.min(pts.length - 2, Math.round(attachFrac * (pts.length - 1))));
            const anchor = pts[pIdx];
            // Fork slightly toward the opposite vertical side or deeper into the pocket
            const subDir = sub === 0 ? (rand() < 0.6 ? -dir : dir) : dir;
            const subLenX = Math.min(
              sameSideGapX * 0.34,
              Math.max(9, maxFwdX * (0.28 + rand() * 0.22))
            );
            const subLenY = Math.min(availY * 0.42, 4 + clampedRatio * 8.5);
            const subPts: { x: number; y: number }[] = [{ x: anchor.x, y: anchor.y }];
            for (let k = 1; k <= 5; k++) {
              const kt = k / 5;
              const sx = Math.min(
                originX + maxGrowWidth * 0.95,
                Math.min(nodeX + sameSideGapX * 0.88, anchor.x + subLenX * kt)
              );
              const sy = Math.max(
                bandMinY,
                Math.min(bandMaxY, anchor.y + subDir * subLenY * Math.pow(kt, 0.72))
              );
              // Keep tertiary twig strictly on the same side of the main spine (never cross the spine!)
              const spineYHere = spineYAtX(sx);
              const safeY =
                dir < 0 ? Math.min(spineYHere - 2.5, sy) : Math.max(spineYHere + 2.5, sy);
              subPts.push({ x: sx, y: Math.max(bandMinY, Math.min(bandMaxY, safeY)) });
            }
            emitPolyline(
              subPts,
              secParent,
              Math.max(0.6, baseThick * 0.52),
              0.55,
              monthBirthProg + branchDur * attachFrac * 0.7,
              branchDur * 0.55,
              nodeId
            );
          }

          nodes.push({
            id: nodeId,
            x: nodeX,
            y: nodeY,
            date: m.lastDate,
            label: `${MONTH_LABELS[m.monthIdx]} ${m.yr}${m.count > 1 ? ` (${m.count} buys)` : ""}`,
            delta: m.totalDelta,
            shares: m.endShares,
            birthProgress: monthBirthProg,
          });
        }
      }
    } else {
      // SINGLE-YEAR VIEW (Quarters & Months):
      // Scoped 92nd-percentile log normalization across this focused year's purchases so
      // every Quarter/Month band sprouts lush, varied, sweeping secondary + tertiary root clusters.
      const scopedDeltas: number[] = [];
      for (const band of yearBands) {
        const evs = eventsByBand.get(band.id);
        if (evs) for (const ev of evs) scopedDeltas.push(ev.delta);
      }
      scopedDeltas.sort((a, b) => a - b);
      const p92Scoped = Math.max(
        0.5,
        scopedDeltas[Math.min(scopedDeltas.length - 1, Math.floor(scopedDeltas.length * 0.92))] ?? 1
      );
      const minScoped = scopedDeltas[0] ?? 0;
      const logMin = Math.log1p(minScoped);
      const logRef = Math.max(logMin + 0.15, Math.log1p(p92Scoped));
      const normScopedRatio = (delta: number): number => {
        const raw = (Math.log1p(delta) - logMin) / (logRef - logMin);
        return Math.max(0.16, Math.min(1.12, 0.16 + Math.max(0, raw) * 0.84));
      };

      for (const band of yearBands) {
        const events = eventsByBand.get(band.id);
        if (!events || events.length === 0) continue;

        const bandMinY = band.yStart + 4;
        const bandMaxY = Math.max(bandMinY + 12, band.yEnd - 4);
        const bandH = bandMaxY - bandMinY;

        const firstEv = events[0];
        const lastEv = events[events.length - 1];
        const spineMidY = bandMinY + bandH * 0.5;
        // Attach near the top of the Quarter/Month band so the spine waits for the taproot tip cleanly
        const tapAttachY = Math.min(spineMidY, band.yStart + Math.min(10, bandH * 0.18));
        const tapAttach = sampleTaprootAtY(tapAttachY);
        const spineStartX = tapAttach.x;
        const spineAvailW = Math.max(80, originX + maxGrowWidth * 0.92 - spineStartX);

        const spineWaveAmp = Math.min(bandH * 0.08, 7.0);
        const spineWaveFreq = 1.6 + rand() * 1.2;
        const spineWavePhase = rand() * Math.PI * 2;
        const spineYAtX = (x: number): number => {
          const u = Math.max(0, Math.min(1, (x - spineStartX) / Math.max(1, spineAvailW)));
          const shoulderT = Math.min(1, u / 0.07);
          const baseY =
            tapAttachY + (spineMidY - tapAttachY) * (0.5 - 0.5 * Math.cos(shoulderT * Math.PI));
          return (
            baseY +
            Math.sin(u * Math.PI * spineWaveFreq + spineWavePhase) *
              spineWaveAmp *
              Math.min(1, Math.max(0, (u - 0.04) * 5))
          );
        };

        const bandSpanY = Math.max(1, band.yEnd - band.yStart);
        const rawXs: number[] = events.map((ev, k) => {
          const timeFrac = Math.max(0, Math.min(1, (ev.tapY - band.yStart) / bandSpanY));
          const idxFrac = events.length === 1 ? 0.28 : k / Math.max(1, events.length - 1);
          const blended = events.length === 1 ? 0.28 : 0.07 + (0.55 * timeFrac + 0.45 * idxFrac) * 0.86;
          return spineStartX + blended * spineAvailW;
        });
        const minGapX = Math.min(24, (spineAvailW * 0.88) / Math.max(1, events.length));
        for (let k = 1; k < rawXs.length; k++) {
          if (rawXs[k] < rawXs[k - 1] + minGapX * 0.82) {
            rawXs[k] = rawXs[k - 1] + minGapX * 0.82;
          }
        }
        const maxX = rawXs[rawXs.length - 1];
        const maxAllowedX = spineStartX + spineAvailW * 0.94;
        if (maxX > maxAllowedX && maxX > spineStartX + 10) {
          const compress = (maxAllowedX - spineStartX) / (maxX - spineStartX);
          for (let k = 0; k < rawXs.length; k++) {
            rawXs[k] = spineStartX + (rawXs[k] - spineStartX) * compress;
          }
        }

        const spineEndX = Math.min(
          originX + maxGrowWidth * 0.94,
          rawXs[rawXs.length - 1] + Math.min(36, spineAvailW * 0.08)
        );
        const spineSteps = Math.max(14, Math.min(48, Math.round((spineEndX - spineStartX) / 14)));
        const spineStartProg = Math.max(tapAttach.progress, firstEv.eventProg);
        const spineSpanProg = Math.max(stepProg * 2.0, lastEv.eventProg - spineStartProg);
        const spinePts: { x: number; y: number }[] = [];
        for (let s = 0; s <= spineSteps; s++) {
          const u = s / spineSteps;
          const x = spineStartX + (spineEndX - spineStartX) * u;
          spinePts.push({ x, y: spineYAtX(x) });
        }
        const spineThick = Math.min(2.6, 1.4 + Math.sqrt(events.length) * 0.24);
        const spineParent = emitPolyline(
          spinePts,
          tapAttach.segIdx,
          spineThick,
          0.42,
          spineStartProg,
          spineSpanProg
        );

        for (let k = 0; k < events.length; k++) {
          const ev = events[k];
          const nodeX = rawXs[k];
          const nodeY = spineYAtX(nodeX);
          const dir = k % 2 === 0 ? -1 : 1;
          const availY =
            dir < 0 ? Math.max(8, nodeY - bandMinY - 2) : Math.max(8, bandMaxY - nodeY - 2);

          const nextSameSideX =
            k + 2 < rawXs.length ? rawXs[k + 2] : originX + maxGrowWidth * 0.95;
          const sameSideGapX = Math.max(18, Math.min(spineAvailW * 0.48, nextSameSideX - nodeX));

          const ratio = normScopedRatio(ev.delta);
          const clampedRatio = Math.min(1, ratio);
          const targetVert = Math.max(8, Math.min(availY * 0.95, 7 + clampedRatio * (availY * 0.88)));
          const maxFwdX = Math.min(
            sameSideGapX * 0.82,
            Math.max(18, sameSideGapX * (0.18 + ratio * 0.58))
          );
          const baseThick = 0.85 + clampedRatio * 2.6;
          const branchDur = Math.min(0.08, stepProg * (2.0 + clampedRatio * 2.6));
          const evSpineFrac = Math.max(
            0,
            Math.min(1, (nodeX - spineStartX) / Math.max(1, spineEndX - spineStartX))
          );
          const evBirthProg = Math.max(
            ev.eventProg,
            spineStartProg + evSpineFrac * spineSpanProg * 0.72
          );
          const purchaseId = `${ev.date}-${ev.idx}`;

          const shape = Math.floor(rand() * 3);
          const steps = Math.max(8, Math.min(18, Math.round((targetVert + maxFwdX) / 6)));
          const wavePhase = rand() * Math.PI * 2;
          const waveFreq = 1.4 + rand() * 1.6;
          const waveAmpY = Math.min(availY * 0.16, 1.8 + clampedRatio * 4.5);
          const pts: { x: number; y: number }[] = [{ x: nodeX, y: nodeY }];

          for (let s = 1; s <= steps; s++) {
            const t = s / steps;
            let vertProf: number;
            let horizProf: number;
            if (shape === 0) {
              vertProf = Math.pow(t, 0.45);
              horizProf = Math.pow(t, 1.08);
            } else if (shape === 1) {
              vertProf = 0.5 - 0.5 * Math.cos(t * Math.PI);
              horizProf = t;
            } else {
              vertProf = Math.pow(t, 0.85);
              horizProf = Math.pow(t, 0.82);
            }

            const yWave = Math.sin(t * Math.PI * waveFreq + wavePhase) * waveAmpY * Math.sin(t * Math.PI);
            const dx = maxFwdX * horizProf;
            const dy = dir * targetVert * vertProf + yWave;

            const clampedX = Math.max(
              nodeX - sameSideGapX * 0.08,
              Math.min(originX + maxGrowWidth * 0.95, Math.min(nodeX + sameSideGapX * 0.86, nodeX + dx))
            );
            const clampedY = Math.max(bandMinY, Math.min(bandMaxY, nodeY + dy));
            pts.push({ x: clampedX, y: clampedY });
          }

          const secParent = emitPolyline(pts, spineParent, baseThick, 0.54, evBirthProg, branchDur, purchaseId);

          // Sprout 1–2 delicate tertiary sub-rootlets off medium & larger purchases
          const subCount = ratio > 0.72 ? 2 : ratio > 0.34 ? 1 : 0;
          for (let sub = 0; sub < subCount; sub++) {
            const attachFrac = sub === 0 ? 0.36 + rand() * 0.16 : 0.64 + rand() * 0.14;
            const pIdx = Math.max(1, Math.min(pts.length - 2, Math.round(attachFrac * (pts.length - 1))));
            const anchor = pts[pIdx];
            const subDir = sub === 0 ? (rand() < 0.6 ? -dir : dir) : dir;
            const subLenX = Math.min(
              sameSideGapX * 0.36,
              Math.max(10, maxFwdX * (0.28 + rand() * 0.24))
            );
            const subLenY = Math.min(availY * 0.44, 5 + clampedRatio * 12);
            const subPts: { x: number; y: number }[] = [{ x: anchor.x, y: anchor.y }];
            for (let j = 1; j <= 5; j++) {
              const jt = j / 5;
              const sx = Math.min(
                originX + maxGrowWidth * 0.95,
                Math.min(nodeX + sameSideGapX * 0.88, anchor.x + subLenX * jt)
              );
              const sy = Math.max(
                bandMinY,
                Math.min(bandMaxY, anchor.y + subDir * subLenY * Math.pow(jt, 0.72))
              );
              const spineYHere = spineYAtX(sx);
              const safeY =
                dir < 0 ? Math.min(spineYHere - 2.5, sy) : Math.max(spineYHere + 2.5, sy);
              subPts.push({ x: sx, y: Math.max(bandMinY, Math.min(bandMaxY, safeY)) });
            }
            emitPolyline(
              subPts,
              secParent,
              Math.max(0.6, baseThick * 0.52),
              0.55,
              evBirthProg + branchDur * attachFrac * 0.7,
              branchDur * 0.55,
              purchaseId
            );
          }

          nodes.push({
            id: purchaseId,
            x: nodeX,
            y: nodeY,
            date: ev.date,
            delta: ev.delta,
            shares: ev.shares,
            birthProgress: evBirthProg,
          });
        }
      }
    }
  }

  // =========================================================================
  // STYLE 2 — "hierarchy": True Multi-Scale Fractal Botanical Hierarchy
  //   - All Years:    Each Year    → trunk → up to 4 Quarterly limbs (Q1–Q4)
  //   - Quarters:     Each Quarter → trunk → up to 3 Monthly limbs (e.g. Jan–Mar)
  //   - Months:       Each Month   → trunk → up to 5 Weekly limbs (W1–W5)
  // =========================================================================
  else if (branchingStyle === "hierarchy") {
    interface SubLimbAgg {
      bandId: string;
      subKey: string;
      sortOrder: number;
      label: string;
      count: number;
      totalDelta: number;
      endShares: number;
      firstDate: string;
      lastDate: string;
      firstProg: number;
      lastProg: number;
    }

    const limbsByBand = new Map<string, SubLimbAgg[]>();
    const allLimbDeltas: number[] = [];

    for (const band of yearBands) {
      const events = eventsByBand.get(band.id);
      if (!events || events.length === 0) continue;

      const subMap = new Map<string, SubLimbAgg>();
      for (const ev of events) {
        let subKey: string;
        let sortOrder: number;
        let baseLabel: string;

        if (!focusedYear) {
          // All-Years -> group each Year into Q1..Q4
          const qId = quarterOfDate(ev.date);
          sortOrder = Number(qId.slice(1)) - 1;
          subKey = qId;
          baseLabel = `${band.id} ${qId}`;
        } else if (yearGranularity === "quarters") {
          // Single-Year Quarters -> group each Quarter into its 3 Months
          const mIdx = Math.max(0, Math.min(11, (Number(ev.date.slice(5, 7)) || 1) - 1));
          sortOrder = mIdx;
          subKey = MONTH_LABELS[mIdx];
          baseLabel = `${MONTH_LABELS[mIdx]} ${focusedYear}`;
        } else {
          // Single-Year Months -> group each Month into its Weeks (W1..W5)
          const day = Math.max(1, Math.min(31, Number(ev.date.slice(8, 10)) || 1));
          const wk = Math.min(5, Math.floor((day - 1) / 7) + 1);
          sortOrder = wk;
          subKey = `W${wk}`;
          baseLabel = `${band.id} ${focusedYear} · W${wk}`;
        }

        let agg = subMap.get(subKey);
        if (!agg) {
          agg = {
            bandId: band.id,
            subKey,
            sortOrder,
            label: baseLabel,
            count: 0,
            totalDelta: 0,
            endShares: ev.shares,
            firstDate: ev.date,
            lastDate: ev.date,
            firstProg: ev.eventProg,
            lastProg: ev.eventProg,
          };
          subMap.set(subKey, agg);
        }
        agg.count += 1;
        agg.totalDelta += ev.delta;
        agg.endShares = ev.shares;
        agg.lastDate = ev.date;
        agg.lastProg = ev.eventProg;
      }

      const limbList = Array.from(subMap.values()).sort((a, b) => a.sortOrder - b.sortOrder);
      for (const l of limbList) allLimbDeltas.push(l.totalDelta);
      limbsByBand.set(band.id, limbList);
    }

    // Robust 92nd-percentile log normalization so an outlier deposit never crushes normal limbs
    allLimbDeltas.sort((a, b) => a - b);
    const p92Limb = Math.max(
      0.5,
      allLimbDeltas[Math.min(allLimbDeltas.length - 1, Math.floor(allLimbDeltas.length * 0.92))] ?? 1
    );
    const minLimb = allLimbDeltas[0] ?? 0;
    const logMin = Math.log1p(minLimb);
    const logRef = Math.max(logMin + 0.15, Math.log1p(p92Limb));
    const normLimbRatio = (delta: number): number => {
      const raw = (Math.log1p(delta) - logMin) / (logRef - logMin);
      return Math.max(0.16, Math.min(1.0, 0.16 + Math.max(0, raw) * 0.84));
    };

    for (const band of yearBands) {
      const limbList = limbsByBand.get(band.id);
      if (!limbList || limbList.length === 0) continue;

      const bandMinY = band.yStart + 4;
      const bandMaxY = Math.max(bandMinY + 14, band.yEnd - 4);
      const bandH = bandMaxY - bandMinY;

      // Primary Trunk attaches near the top of the band so it never starts ahead of the taproot tip
      const trunkStartY = Math.min(bandMinY + bandH * 0.5, band.yStart + Math.min(12, bandH * 0.22));
      const tapAttach = sampleTaprootAtY(trunkStartY);
      const trunkLen = Math.min(58, Math.max(28, maxGrowWidth * 0.068));
      const forkX = tapAttach.x + trunkLen;
      const forkY = bandMinY + bandH * 0.5;

      const trunkPts: { x: number; y: number }[] = [];
      for (let s = 0; s <= 6; s++) {
        const t = s / 6;
        const x = tapAttach.x + trunkLen * t;
        const y =
          trunkStartY +
          (forkY - trunkStartY) * (0.5 - 0.5 * Math.cos(t * Math.PI)) +
          Math.sin(t * Math.PI) * (rand() - 0.5) * 3;
        trunkPts.push({ x, y });
      }
      const trunkStartProg = Math.max(tapAttach.progress, limbList[0].firstProg);
      const trunkDur = Math.max(stepProg * 1.2, (limbList[0].lastProg - trunkStartProg) * 0.4);
      const trunkSegIdx = emitPolyline(
        trunkPts,
        tapAttach.segIdx,
        2.6,
        0.24,
        trunkStartProg,
        trunkDur
      );

      // Fan out organically into disjoint vertical sub-lanes (Quarters / Months / Weeks)
      const laneH = bandH / Math.max(1, limbList.length);
      limbList.forEach((limb, idx) => {
        const laneMinY = bandMinY + idx * laneH + 2;
        const laneMaxY = bandMinY + (idx + 1) * laneH - 2;
        const laneMidY = (laneMinY + laneMaxY) * 0.5;

        const ratio = normLimbRatio(limb.totalDelta);
        const availW = Math.max(60, originX + maxGrowWidth * 0.92 - forkX);
        const limbLen = Math.max(28, Math.min(availW, 24 + ratio * (availW - 24)));
        const baseThick = 1.05 + ratio * 2.95;
        const limbBirthProg = Math.min(
          0.982,
          Math.max(trunkStartProg + trunkDur * 0.6, limb.firstProg)
        );
        const limbDur = Math.max(
          stepProg * 2.0,
          Math.min(0.996 - limbBirthProg, limb.lastProg - limbBirthProg + stepProg)
        );
        const nodeId = `${band.id}-${limb.subKey}`;

        const steps = Math.max(10, Math.min(28, Math.round(limbLen / 16)));
        const waveFreq = 1.3 + rand() * 1.5;
        const wavePhase = rand() * Math.PI * 2;
        const waveAmp = Math.min((laneMaxY - laneMinY) * 0.34, 2.4 + ratio * 5.2);

        const pts: { x: number; y: number }[] = [{ x: forkX, y: forkY }];
        const nodeStep = Math.max(2, Math.round(steps * 0.2));
        let nodeX = forkX + Math.min(20, limbLen * 0.22);
        let nodeY = laneMidY;

        for (let s = 1; s <= steps; s++) {
          const t = s / steps;
          const x = forkX + limbLen * t;
          // Smooth S-curve fan transition from trunk fork into this sub-period's dedicated lane
          const laneBlend = Math.min(1, Math.pow(t / 0.28, 0.85));
          const smoothLaneY = forkY + (laneMidY - forkY) * (0.5 - 0.5 * Math.cos(laneBlend * Math.PI));
          const wave = Math.sin(t * Math.PI * waveFreq + wavePhase) * waveAmp * Math.min(1, t * 2.5);
          const y = Math.max(laneMinY, Math.min(laneMaxY, smoothLaneY + wave));
          pts.push({ x, y });
          if (s === nodeStep) {
            nodeX = x;
            nodeY = y;
          }
        }

        emitPolyline(pts, trunkSegIdx, baseThick, 0.58, limbBirthProg, limbDur, nodeId);

        const displayLabel =
          limb.count === 1 && focusedYear && yearGranularity === "months"
            ? `${limb.lastDate} (${limb.subKey})`
            : `${limb.label}${limb.count > 1 ? ` (${limb.count} buys)` : ""}`;

        const nodeBirthProg = Math.min(
          0.992,
          limbBirthProg + ((nodeStep - 1) / steps) * limbDur * 0.72
        );

        nodes.push({
          id: nodeId,
          x: nodeX,
          y: nodeY,
          date: limb.lastDate,
          label: displayLabel,
          delta: limb.totalDelta,
          shares: limb.endShares,
          birthProgress: nodeBirthProg,
        });
      });
    }
  }

  // =========================================================================
  // STYLE 3 — "strata": Direct Taproot Lateral Roots ("Horizontal Strata")
  // =========================================================================
  else if (branchingStyle === "strata") {
    interface StrataItem {
      id: string;
      date: string;
      label?: string;
      delta: number;
      shares: number;
      y: number;
      tapX: number;
      tapSegIdx: number;
      birthProg: number;
      durProg: number;
    }

    const items: StrataItem[] = [];
    for (const band of yearBands) {
      const events = eventsByBand.get(band.id);
      if (!events || events.length === 0) continue;

      const bandH = Math.max(12, band.yEnd - band.yStart);
      const avgGap = bandH / events.length;

      // In dense All-Years bands (< 4.5px per buy), aggregate cleanly by Month so rows never collide;
      // in Single-Year or sparse bands, every individual purchase attaches directly at exact Y = date!
      if (!focusedYear && avgGap < 4.5 && events.length > 10) {
        const byMonth = new Map<string, PurchaseEvent[]>();
        for (const ev of events) {
          const mKey = ev.date.slice(0, 7);
          let list = byMonth.get(mKey);
          if (!list) {
            list = [];
            byMonth.set(mKey, list);
          }
          list.push(ev);
        }
        for (const [mKey, list] of byMonth.entries()) {
          const mid = list[Math.floor(list.length / 2)];
          const totalDelta = list.reduce((acc, e) => acc + e.delta, 0);
          const last = list[list.length - 1];
          const mLabel = monthOfDate(mid.date);
          items.push({
            id: `${mKey}-agg`,
            date: last.date,
            label: `${mLabel} ${band.id} (${list.length} buy${list.length > 1 ? "s" : ""})`,
            delta: totalDelta,
            shares: last.shares,
            y: mid.tapY,
            tapX: mid.tapX,
            tapSegIdx: mid.tapSegIdx,
            birthProg: list[0].eventProg,
            durProg: Math.max(stepProg * 1.8, last.eventProg - list[0].eventProg + stepProg),
          });
        }
      } else {
        for (const ev of events) {
          items.push({
            id: `${ev.date}-${ev.idx}`,
            date: ev.date,
            delta: ev.delta,
            shares: ev.shares,
            y: ev.tapY,
            tapX: ev.tapX,
            tapSegIdx: ev.tapSegIdx,
            birthProg: ev.eventProg,
            durProg: Math.min(0.07, stepProg * 2.2),
          });
        }
      }
    }

    items.sort((a, b) => a.y - b.y);
    const maxItemDelta = Math.max(1, ...items.map((it) => it.delta));

    for (let k = 0; k < items.length; k++) {
      const it = items[k];
      const prevGap = k > 0 ? it.y - items[k - 1].y : 16;
      const nextGap = k + 1 < items.length ? items[k + 1].y - it.y : 16;
      const localGap = Math.max(2, Math.min(prevGap, nextGap));

      const ratio = Math.pow(Math.max(0, Math.min(1, it.delta / maxItemDelta)), 0.78);
      const availW = Math.max(80, originX + maxGrowWidth * 0.92 - it.tapX);
      const rootLen = Math.max(14, Math.min(availW, 14 + ratio * (availW - 14)));
      const baseThick = 0.75 + ratio * 2.65;

      // Wave amplitude strictly < 0.32 * localGap -> 100% mathematically zero crossings!
      const waveAmp = Math.min(4.2, localGap * 0.30);
      const waveFreq = 1.4 + rand() * 2.0;
      const wavePhase = rand() * Math.PI * 2;
      const steps = Math.max(6, Math.min(24, Math.round(rootLen / 16)));

      const pts: { x: number; y: number }[] = [{ x: it.tapX, y: it.y }];
      for (let s = 1; s <= steps; s++) {
        const t = s / steps;
        const x = it.tapX + rootLen * t;
        const y = it.y + Math.sin(t * Math.PI * waveFreq + wavePhase) * waveAmp * Math.min(1, t * 3);
        pts.push({ x, y });
      }

      emitPolyline(pts, it.tapSegIdx, baseThick, 0.56, it.birthProg, it.durProg, it.id);

      nodes.push({
        id: it.id,
        x: it.tapX,
        y: it.y,
        date: it.date,
        label: it.label,
        delta: it.delta,
        shares: it.shares,
        birthProgress: it.birthProg,
      });
    }
  }

  // =========================================================================
  // STYLE 4 — "organic": Gnarled Lateral Tree-Root Network (Spatial-Grid Non-Crossing)
  // =========================================================================
  else if (branchingStyle === "organic") {
    const grid = new SegmentSpatialGrid(12);
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      grid.insert(i, s.x0, s.y0, s.x1, s.y1);
    }

    const segStepLen = 5.2;
    const minClearance = 4.2;

    const pushGridSegment = (seg: MyceliumSegment): number => {
      const idx = pushSegment(seg);
      grid.insert(idx, seg.x0, seg.y0, seg.x1, seg.y1);
      return idx;
    };

    const isClear = (
      ax: number,
      ay: number,
      bx: number,
      by: number,
      ignoreSegA: number,
      ignoreSegB: number,
      originAttachX: number,
      originAttachY: number,
      stepIndex: number,
      minY: number,
      maxY: number
    ): boolean => {
      if (bx < 6 || bx > width - rightMargin || by < minY || by > maxY) {
        return false;
      }
      const candidates = grid.query(ax, ay, bx, by, minClearance + 2);
      for (let k = 0; k < candidates.length; k++) {
        const idx = candidates[k];
        if (idx === ignoreSegA || idx === ignoreSegB) continue;
        const other = segments[idx];

        const sharesStart =
          (Math.abs(other.x0 - ax) < 0.7 && Math.abs(other.y0 - ay) < 0.7) ||
          (Math.abs(other.x1 - ax) < 0.7 && Math.abs(other.y1 - ay) < 0.7);
        if (sharesStart) continue;

        if (segmentsIntersect(ax, ay, bx, by, other.x0, other.y0, other.x1, other.y1)) {
          return false;
        }

        if (stepIndex <= 2) {
          if (other.isTaproot) continue;
          const touchesOrigin =
            (Math.abs(other.x0 - originAttachX) < 1.2 && Math.abs(other.y0 - originAttachY) < 1.2) ||
            (Math.abs(other.x1 - originAttachX) < 1.2 && Math.abs(other.y1 - originAttachY) < 1.2);
          if (touchesOrigin) continue;
        }

        if (pointToSegmentDist(bx, by, other.x0, other.y0, other.x1, other.y1) < minClearance) {
          return false;
        }
      }
      return true;
    };

    const growAvoidingTendril = (
      x0: number,
      y0: number,
      tx: number,
      ty: number,
      parentSegIdx: number,
      startProg: number,
      durationProg: number,
      minY: number,
      maxY: number,
      initialKickAngle: number
    ): { trail: TrailPoint[]; lastSegIdx: number; endX: number; endY: number } => {
      const directDist = Math.hypot(tx - x0, ty - y0);
      const maxSteps = Math.max(3, Math.round((directDist * 1.55) / segStepLen) + 3);
      const estSteps = Math.max(2, Math.round((directDist * 1.1) / segStepLen));
      const stepDur = durationProg / estSteps;

      let cx = x0;
      let cy = y0;
      let angle = Math.atan2(ty - y0, Math.max(1, tx - x0)) + initialKickAngle;
      let angVel = (rand() - 0.5) * 0.14;
      let prevSegIdx = parentSegIdx;
      let lastSegIdx = parentSegIdx;
      const trail: TrailPoint[] = [];

      for (let s = 0; s < maxSteps; s++) {
        const remDist = Math.hypot(tx - cx, ty - cy);
        if (remDist < segStepLen * 0.85 || cx >= tx - 1) break;

        const aimAngle = Math.atan2(ty - cy, Math.max(1, tx - cx));
        angVel = angVel * 0.72 + (rand() - 0.5) * 0.22;
        angle += wrapAngleDiff(aimAngle, angle) * 0.28 + angVel;

        const offsets = [0, 0.22, -0.22, 0.45, -0.45, 0.72, -0.72, 1.05, -1.05];
        let placed = false;

        for (let o = 0; o < offsets.length; o++) {
          const tryAngle = angle + offsets[o];
          if (Math.cos(tryAngle) < 0.05) continue;
          const step = Math.min(segStepLen, remDist);
          const nx = cx + Math.cos(tryAngle) * step;
          const ny = cy + Math.sin(tryAngle) * step;

          if (isClear(cx, cy, nx, ny, lastSegIdx, prevSegIdx, x0, y0, s, minY, maxY)) {
            prevSegIdx = lastSegIdx;
            lastSegIdx = pushGridSegment({
              x0: cx,
              y0: cy,
              x1: nx,
              y1: ny,
              thickness: 0.65,
              birthProgress: startProg + Math.min(s, estSteps) * stepDur,
              growDuration: stepDur * 1.45,
              isTaproot: false,
              parentSegIdx: prevSegIdx,
            });
            cx = nx;
            cy = ny;
            angle = tryAngle;
            placed = true;
            trail.push({ x: cx, y: cy, segIdx: lastSegIdx });
            break;
          }
        }

        if (!placed) break;
      }

      return { trail, lastSegIdx, endX: cx, endY: cy };
    };

    const lengthBoost = focusedYear ? 1.35 : 1.0;

    interface LateralNode {
      x: number;
      y: number;
      segIdx: number;
      depth: number; // 0 = main runner, 1+ = side offshoot
    }
    const stratumPool = new Map<string, LateralNode[]>();
    const stratumFrontier = new Map<string, LateralNode>();

    for (let i = 0; i < scopedHistory.length; i++) {
      const delta = scopedHistory[i].delta;
      if (delta <= 0.0001) continue;

      const bandKey = dateToBandKey(scopedHistory[i].date);
      let pool = stratumPool.get(bandKey);
      if (!pool) {
        pool = [];
        stratumPool.set(bandKey, pool);
      }

      const band = bandByKey.get(bandKey) ?? { yStart: topPad, yEnd: topPad + usableHeight };
      const bandMinY = band.yStart + 4;
      const bandMaxY = Math.max(bandMinY + 8, band.yEnd - 4);
      const bandH = bandMaxY - bandMinY;

      const eventProg = i / totalSpan;
      const tapPt = taprootPoints[i];
      const eventY = Math.max(bandMinY, Math.min(bandMaxY, tapPt.y));

      const ratio = Math.pow(Math.max(0, Math.min(1, delta / maxDelta)), 0.72);
      const baseThickness = 0.85 + ratio * 2.45;
      const branchDur = Math.min(0.08, stepProg * (1.8 + ratio * 2.2));
      const purchaseId = `${scopedHistory[i].date}-${i}`;

      let parent: LateralNode;
      const frontier = stratumFrontier.get(bandKey);
      if (pool.length === 0 || !frontier) {
        parent = { x: tapPt.x, y: eventY, segIdx: tapPt.segIdx, depth: 0 };
      } else if (rand() < 0.56) {
        parent = frontier;
      } else {
        const candidates = pool.filter((p) => p.depth <= 1);
        const src = candidates.length > 0 ? candidates : pool;
        const pickIdx = Math.floor(Math.pow(rand(), 0.75) * src.length);
        parent = src[Math.min(src.length - 1, pickIdx)];
      }

      const nodeX = parent.x;
      const nodeY = parent.y;

      const isMainAdvance = parent === frontier || pool.length === 0;
      const spanScale = isMainAdvance ? 0.16 + ratio * 0.16 : 0.09 + ratio * 0.15;
      const targetDeltaX = Math.max(
        24,
        Math.min(maxGrowWidth * 0.34, (maxGrowWidth * spanScale + rand() * 26) * lengthBoost)
      );
      const tipX = Math.min(width - rightMargin, nodeX + targetDeltaX);

      const roomAbove = nodeY - bandMinY;
      const roomBelow = bandMaxY - nodeY;
      const dirBias = roomBelow > roomAbove ? 1 : -1;
      const dir = rand() < 0.72 ? dirBias : -dirBias;
      const driftMag = Math.min(bandH * 0.72, 10 + rand() * (bandH * 0.48) + ratio * 10);
      const tipY = Math.max(bandMinY + 2, Math.min(bandMaxY - 2, nodeY + dir * driftMag));

      const curl = (rand() < 0.5 ? 1 : -1) * (0.28 + rand() * 0.42);

      const grown = growAvoidingTendril(
        nodeX,
        nodeY,
        tipX,
        tipY,
        parent.segIdx,
        eventProg,
        branchDur,
        bandMinY,
        bandMaxY,
        curl
      );

      const childDepth = isMainAdvance ? 0 : parent.depth + 1;
      const nSegs = Math.max(1, grown.trail.length);

      for (let sIdx = 0; sIdx < grown.trail.length; sIdx++) {
        const tp = grown.trail[sIdx];
        const seg = segments[tp.segIdx];
        if (seg) {
          seg.nodeId = purchaseId;
          const t = (sIdx + 1) / nSegs;
          seg.thickness = Math.max(0.55, baseThickness * (1 - t * 0.54));
        }
        const lNode: LateralNode = {
          x: tp.x,
          y: tp.y,
          segIdx: tp.segIdx,
          depth: childDepth,
        };
        pool.push(lNode);
        const curFront = stratumFrontier.get(bandKey);
        if (!curFront || lNode.x > curFront.x) {
          stratumFrontier.set(bandKey, lNode);
        }
      }

      if (grown.trail.length > 0 || pool.length === 0) {
        nodes.push({
          id: purchaseId,
          x: nodeX,
          y: nodeY,
          date: scopedHistory[i].date,
          delta: scopedHistory[i].delta,
          shares: scopedHistory[i].shares,
          birthProgress: eventProg,
        });
      }
    }

    // Uniform horizontal normalization so the widest stratum fills ~92% of the cutaway
    let maxBranchX = originX + 1;
    for (let i = 0; i < segments.length; i++) {
      const s = segments[i];
      if (!s.isTaproot) {
        if (s.x0 > maxBranchX) maxBranchX = s.x0;
        if (s.x1 > maxBranchX) maxBranchX = s.x1;
      }
    }
    const actualSpanX = maxBranchX - originX;
    const targetSpanX = maxGrowWidth * 0.92;
    if (actualSpanX > 20) {
      const scaleX = Math.min(2.2, targetSpanX / actualSpanX);
      for (let i = 0; i < segments.length; i++) {
        const s = segments[i];
        if (!s.isTaproot) {
          const parentIsTap = s.parentSegIdx >= 0 && segments[s.parentSegIdx]?.isTaproot;
          if (!parentIsTap) {
            s.x0 = originX + (s.x0 - originX) * scaleX;
          }
          s.x1 = originX + (s.x1 - originX) * scaleX;
        }
      }
      for (let i = 0; i < nodes.length; i++) {
        const n = nodes[i];
        if (Math.abs(n.x - originX) > 10) {
          n.x = originX + (n.x - originX) * scaleX;
        }
      }
    }
  }

  return {
    segments,
    nodes,
    yearBands,
    totalHeight: topPad + usableHeight,
    isYtd,
    latestDateY,
  };
}

/**
 * Zero-lag luminous tip-growth renderer with living taproot secondary thickening
 * and interactive branching-point purchase nodes.
 */
export function drawMyceliumToCanvas(
  ctx: CanvasRenderingContext2D,
  network: MyceliumNetwork,
  palette: Palette,
  progress: number,
  dimmed = false,
  hoveredNodeId: string | null = null
): void {
  if (network.segments.length === 0) return;

  ctx.save();
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const growingTips: { x: number; y: number }[] = [];

  const drawPass = (
    widthMul: number,
    alphaMul: number,
    colorFn: (seg: MyceliumSegment, liveThick: number) => string,
    collectTips: boolean
  ) => {
    for (let i = 0; i < network.segments.length; i++) {
      const s = network.segments[i];
      const elapsed = progress - s.birthProgress;
      if (elapsed <= 0) continue;

      const growT = Math.min(1, elapsed / Math.max(0.003, s.growDuration));
      const ex = s.x0 + (s.x1 - s.x0) * growT;
      const ey = s.y0 + (s.y1 - s.y0) * growT;

      const liveThick = s.isTaproot
        ? 0.9 + Math.pow(Math.max(0, Math.min(1, elapsed)), 0.72) * 4.3
        : 0.6 + (s.thickness - 0.6) * Math.min(1, elapsed / 0.08);

      const baseAlpha = s.isTaproot
        ? 0.96
        : Math.min(0.92, 0.44 + (liveThick - 0.55) * 0.24);

      // Hover Spotlight Dimming: softly dim non-hovered branches so the hovered branch leaps into focus
      let spotlightMul = 1.0;
      if (!dimmed && hoveredNodeId) {
        if (s.nodeId === hoveredNodeId) spotlightMul = 1.0;
        else if (s.isTaproot) spotlightMul = 0.68;
        else spotlightMul = 0.26;
      }

      ctx.strokeStyle = colorFn(s, liveThick);
      ctx.lineWidth = liveThick * widthMul;
      ctx.globalAlpha = (dimmed ? baseAlpha * 0.24 : baseAlpha * spotlightMul) * alphaMul;

      ctx.beginPath();
      ctx.moveTo(s.x0, s.y0);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      if (collectTips && !dimmed && growT < 0.98) {
        growingTips.push({ x: ex, y: ey });
      }
    }
  };

  if (!dimmed) {
    drawPass(2.7, 0.16, () => palette.glow, false);
  }
  drawPass(
    1.0,
    1.0,
    (seg, liveThick) =>
      seg.isTaproot
        ? palette.accent
        : liveThick > 1.45
          ? palette.secondary
          : palette.primary,
    true
  );

  if (!dimmed && hoveredNodeId) {
    // Highlight the ENTIRE hovered purchase branch (wide luminous glow + crisp bright core)
    for (let pass = 0; pass < 2; pass++) {
      for (let i = 0; i < network.segments.length; i++) {
        const s = network.segments[i];
        if (s.nodeId !== hoveredNodeId) continue;
        const elapsed = progress - s.birthProgress;
        if (elapsed <= 0) continue;
        const growT = Math.min(1, elapsed / Math.max(0.003, s.growDuration));
        const ex = s.x0 + (s.x1 - s.x0) * growT;
        const ey = s.y0 + (s.y1 - s.y0) * growT;
        const liveThick = 0.6 + (s.thickness - 0.6) * Math.min(1, elapsed / 0.08);

        ctx.strokeStyle = pass === 0 ? palette.glow : "#ffffff";
        ctx.lineWidth = pass === 0 ? Math.max(5.5, liveThick * 4.2) : Math.max(1.9, liveThick * 1.45);
        ctx.globalAlpha = pass === 0 ? 0.36 : 0.94;
        ctx.beginPath();
        ctx.moveTo(s.x0, s.y0);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      }
    }
  }

  if (!dimmed && network.nodes.length > 0) {
    for (let i = 0; i < network.nodes.length; i++) {
      const node = network.nodes[i];
      if (progress < node.birthProgress) continue;
      const isHovered = hoveredNodeId === node.id;

      if (isHovered) {
        ctx.fillStyle = palette.glow;
        ctx.globalAlpha = 0.34;
        ctx.beginPath();
        ctx.arc(node.x, node.y, 7.5, 0, Math.PI * 2);
        ctx.fill();

        ctx.fillStyle = "#ffffff";
        ctx.globalAlpha = 1.0;
        ctx.beginPath();
        ctx.arc(node.x, node.y, 3.4, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillStyle = palette.accent;
        ctx.globalAlpha = hoveredNodeId ? 0.28 : 0.82;
        ctx.beginPath();
        ctx.arc(node.x, node.y, 2.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  if (!dimmed && progress < 0.995 && growingTips.length > 0) {
    ctx.fillStyle = palette.accent;
    ctx.globalAlpha = 0.85;
    for (let i = 0; i < growingTips.length; i++) {
      const tip = growingTips[i];
      ctx.beginPath();
      ctx.arc(tip.x, tip.y, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.restore();
}

/**
 * Hit-test pointer coordinates `(localX, localY)` in soil-cutaway space against
 * BOTH purchase nodes AND every active segment of their purchase branches.
 */
export function hitTestPurchaseBranch(
  network: MyceliumNetwork,
  localX: number,
  localY: number,
  progress: number
): PurchaseNode | null {
  if (progress <= 0 || network.nodes.length === 0) return null;

  const nodeById = new Map<string, PurchaseNode>();
  let bestNode: PurchaseNode | null = null;
  let bestScore = Infinity;

  // 1. Check direct node proximity (slight priority when directly over a node dot)
  for (let i = 0; i < network.nodes.length; i++) {
    const node = network.nodes[i];
    if (progress < node.birthProgress) continue;
    nodeById.set(node.id, node);
    const d = Math.hypot(localX - node.x, localY - node.y);
    if (d <= 12 && d < bestScore) {
      bestScore = d;
      bestNode = node;
    }
  }

  // 2. Check distance to every active segment belonging to a purchase branch
  for (let i = 0; i < network.segments.length; i++) {
    const s = network.segments[i];
    if (!s.nodeId) continue;
    const elapsed = progress - s.birthProgress;
    if (elapsed <= 0) continue;
    const node = nodeById.get(s.nodeId);
    if (!node) continue;

    const growT = Math.min(1, elapsed / Math.max(0.003, s.growDuration));
    const ex = s.x0 + (s.x1 - s.x0) * growT;
    const ey = s.y0 + (s.y1 - s.y0) * growT;

    const dx = ex - s.x0;
    const dy = ey - s.y0;
    const lenSq = dx * dx + dy * dy;
    let d: number;
    if (lenSq < 1e-6) {
      d = Math.hypot(localX - s.x0, localY - s.y0);
    } else {
      const t = Math.max(0, Math.min(1, ((localX - s.x0) * dx + (localY - s.y0) * dy) / lenSq));
      d = Math.hypot(localX - (s.x0 + t * dx), localY - (s.y0 + t * dy));
    }

    if (d <= 9.5 && d + 1.5 < bestScore) {
      bestScore = d + 1.5;
      bestNode = node;
    }
  }

  return bestNode;
}
