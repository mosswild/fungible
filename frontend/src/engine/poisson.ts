import { pointInPolygon, type Point } from "./voronoi";

/** Deterministic 32-bit FNV-1a string hash */
export function hashString(str: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Deterministic PRNG (Mulberry32) */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface SpritePlacement {
  x: number;
  y: number;
  scale: number;
  variant: 0 | 1 | 2;
  flipX: boolean;
  /** Subtle outward lean in radians (~±5° for companion mushrooms in pairs/trios) */
  tiltRad: number;
  rank: number;
}

/**
 * Shared Fixed Reference-Price Normalization mushroom count curve.
 * Driven by (shares * reference_price) relative to peak historical portfolio weight —
 * uncapped, scale-invariant, and parameterized by `normalizationScale` (1.0 = Forest Floor 1:1)
 * so views like the 2.5D knoll can easily scale density down or match 1:1.
 */
export function computeContinuousMushroomCount(
  shares: number,
  normalizedWeight?: number,
  peakPortfolioWeight?: number,
  normalizationScale = 1.0
): number {
  if (shares <= 0.0001) return 0;
  const scale = Math.max(0.05, normalizationScale);
  if (
    normalizedWeight !== undefined &&
    peakPortfolioWeight !== undefined &&
    peakPortfolioWeight > 0
  ) {
    const shareOfPeak = Math.max(0, normalizedWeight / peakPortfolioWeight);
    // Match the ^0.65 area exponent so mushroom density stays lush & consistent across all bubble sizes!
    return Math.max(0.08, Math.pow(shareOfPeak, 0.65) * 64 * scale);
  }
  return Math.max(0.08, (Math.pow(shares, 0.36) * 1.0 + 0.18) * scale);
}

/**
 * Organic mycelial colony sprouting inside a Voronoi bubble:
 *   - Mushrooms deterministically form natural forest colonies (tight clumps of 2–3
 *     with singles), separated by open mossy clearings.
 *   - New mushrooms ALWAYS sprout as tiny (~5px) buds and mature smoothly over ~2.6
 *     growth cycles while their colony drifts organically outward as the bubble grows.
 *   - Because colony assignment depends only on rank + ticker seed, every mushroom
 *     keeps its exact colony, companions, variant, and flipX across timeline playback.
 */
export function sampleRankedSprites(
  ticker: string,
  polygon: Point[],
  centroid: Point,
  shares: number,
  radius: number,
  normalizedWeight?: number,
  peakPortfolioWeight?: number,
  normalizationScale = 1.0
): SpritePlacement[] {
  if (shares <= 0.0001 || polygon.length < 3 || radius < 18) return [];

  const continuousCount = computeContinuousMushroomCount(
    shares,
    normalizedWeight,
    peakPortfolioWeight,
    normalizationScale
  );
  const count = Math.max(1, Math.ceil(continuousCount));

  const rand = mulberry32(hashString(`substrate::sprites::${ticker}`));
  const baseAngle = rand() * Math.PI * 2;
  const goldenAngle = 2.399963229728653;

  interface ColonySpec {
    id: number;
    leaderRank: number;
    angleJitter: number;
    radialBias: number;
    memberAngleBase: number;
    members: Array<{
      rank: number;
      memberIdx: number;
      baseScale: number;
      variant: 0 | 1 | 2;
      flipX: boolean;
      offsetAngle: number;
      offsetDist: number;
    }>;
  }

  // Deterministically partition ranks 0..count-1 into 50% singles, 40% pairs, 10% trios
  const colonies: ColonySpec[] = [];
  let nextRank = 0;
  let colonyId = 0;
  while (nextRank < count) {
    const sizeRoll = rand();
    let colonySize: number;
    if (sizeRoll < 0.50) {
      colonySize = 1; // 50% singles
    } else if (sizeRoll < 0.90) {
      colonySize = 2; // 40% pairs
    } else {
      colonySize = 3; // 10% trios
    }

    const colony: ColonySpec = {
      id: colonyId,
      leaderRank: nextRank,
      angleJitter: (rand() - 0.5) * 0.68,
      radialBias: 0.66 + rand() * 0.44,
      memberAngleBase: rand() * Math.PI * 2,
      members: [],
    };

    for (let m = 0; m < colonySize; m++) {
      // Always consume the exact same PRNG sequence for every member in this colony
      // so adding higher ranks later never shifts earlier colonies' traits
      const isLeader = m === 0;
      const baseScale = isLeader
        ? 0.88 + rand() * 0.24
        : 0.62 + rand() * 0.34;
      const variant = Math.floor(rand() * 3) as 0 | 1 | 2;
      const flipX = rand() < 0.5;
      const offsetAngle =
        colony.memberAngleBase + (m - 1) * 2.18 + (rand() - 0.5) * 0.85;
      // Tight, natural cluster spacing around the parent mushroom
      const ringTier = m <= 3 ? 0 : 1;
      const offsetDist = ringTier === 0
        ? 18 + rand() * 20
        : 28 + rand() * 18;

      if (nextRank < count) {
        colony.members.push({
          rank: nextRank,
          memberIdx: m,
          baseScale,
          variant,
          flipX,
          offsetAngle,
          offsetDist,
        });
      }
      nextRank++;
    }

    colonies.push(colony);
    colonyId++;
  }

  const placements: SpritePlacement[] = [];

  for (const colony of colonies) {
    const leaderAge = Math.max(0, continuousCount - colony.leaderRank);

    // Deterministic spoke angle per colony with generous organic angular jitter
    const angle =
      colony.id === 0
        ? Math.PI * 0.5 + colony.angleJitter * 0.45
        : baseAngle + colony.id * goldenAngle + colony.angleJitter;

    const colonyMargin = 38;
    const maxRay = rayToPolygonEdge(centroid, angle, polygon);
    const outerR = Math.max(0, maxRay - colonyMargin);

    // Colonies drift organically outward as newer colonies sprout closer to the center
    const pillClearance = Math.min(outerR * 0.48, 22);
    const radialProgress =
      continuousCount > 0.35
        ? Math.sqrt(Math.min(1, leaderAge / Math.max(1.2, continuousCount)))
        : 0;
    const anchorR = Math.min(
      outerR,
      pillClearance + radialProgress * Math.max(0, outerR - pillClearance) * colony.radialBias
    );

    const anchor: Point = {
      x: centroid.x + Math.cos(angle) * anchorR,
      y: centroid.y + Math.sin(angle) * anchorR,
    };

    for (const member of colony.members) {
      const age = Math.max(0, continuousCount - member.rank);
      const growSpan = member.rank === 0 ? 2.0 : 2.6;
      const growT = Math.min(1, age / growSpan);
      const easedGrow = growT * growT * (3 - 2 * growT);
      const growth = 0.08 + easedGrow * 0.92;
      const finalScale = member.baseScale * growth;

      const safeEdgeMargin = Math.max(18, 36 * finalScale + 12);

      // Companions snuggle tightly around the colony anchor with natural 2.5D horizontal ellipse bias
      // and a gentle ~5° outward lean so paired/trio caps fan naturally apart instead of overlapping flatly
      let pt: Point;
      let tiltRad = 0;
      if (member.memberIdx === 0) {
        pt = { x: anchor.x, y: anchor.y };
      } else {
        const spreadScale = Math.min(1, Math.max(0.55, radius / 95));
        const dx = Math.cos(member.offsetAngle) * member.offsetDist * 1.18 * spreadScale;
        const dy = Math.sin(member.offsetAngle) * member.offsetDist * 0.72 * spreadScale;
        pt = { x: anchor.x + dx, y: anchor.y + dy };
        const fiveDegRad = (5 * Math.PI) / 180;
        tiltRad = dx >= 0 ? fiveDegRad : -fiveDegRad;
      }

      // Pull gently toward centroid if any oblique Voronoi edge is closer than safeEdgeMargin
      for (let pull = 0; pull < 5; pull++) {
        if (minDistToPolygonEdges(pt, polygon) >= safeEdgeMargin) break;
        pt = {
          x: pt.x * 0.74 + centroid.x * 0.26,
          y: pt.y * 0.74 + centroid.y * 0.26,
        };
      }

      if (!pointInPolygon(pt, polygon)) continue;

      placements.push({
        x: pt.x,
        y: pt.y,
        scale: finalScale,
        variant: member.variant,
        flipX: member.flipX,
        tiltRad,
        rank: member.rank,
      });
    }
  }

  // Ultra-light anti-stacking pass: only nudges mushrooms if their stems sit on the
  // exact same spot (< ~15px), preserving tight cozy clusters and natural cap overlap!
  for (let iter = 0; iter < 2; iter++) {
    for (let i = 0; i < placements.length; i++) {
      for (let j = i + 1; j < placements.length; j++) {
        const a = placements[i];
        const b = placements[j];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const d = Math.hypot(dx, dy);
        const avgScale = (a.scale + b.scale) * 0.5;
        const targetSep = Math.max(12, 20 * avgScale);
        if (d > 0.001 && d < targetSep) {
          const push = (targetSep - d) * 0.45;
          const ux = dx / d;
          const uy = dy / d;
          const na = { x: a.x - ux * push, y: a.y - uy * push };
          const nb = { x: b.x + ux * push, y: b.y + uy * push };
          const marginA = Math.max(18, 36 * a.scale + 12);
          const marginB = Math.max(18, 36 * b.scale + 12);
          if (pointInPolygon(na, polygon) && minDistToPolygonEdges(na, polygon) >= marginA) {
            a.x = na.x;
            a.y = na.y;
          }
          if (pointInPolygon(nb, polygon) && minDistToPolygonEdges(nb, polygon) >= marginB) {
            b.x = nb.x;
            b.y = nb.y;
          }
        }
      }
    }
  }

  return placements;
}

function minDistToPolygonEdges(p: Point, polygon: Point[]): number {
  let best = Infinity;
  const n = polygon.length;
  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    let d: number;
    if (lenSq < 1e-6) {
      d = Math.hypot(p.x - a.x, p.y - a.y);
    } else {
      const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
      d = Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
    }
    if (d < best) best = d;
  }
  return best;
}

/** Distance from an interior point along ray `angle` to the nearest polygon edge. */
function rayToPolygonEdge(origin: Point, angle: number, polygon: Point[]): number {
  const dx = Math.cos(angle);
  const dy = Math.sin(angle);
  let bestT = Infinity;
  const n = polygon.length;

  for (let i = 0; i < n; i++) {
    const a = polygon[i];
    const b = polygon[(i + 1) % n];
    const sx = b.x - a.x;
    const sy = b.y - a.y;
    const denom = dx * sy - dy * sx;
    if (Math.abs(denom) < 1e-8) continue;

    const qx = a.x - origin.x;
    const qy = a.y - origin.y;
    const t = (qx * sy - qy * sx) / denom;
    const u = (qx * dy - qy * dx) / denom;
    if (t >= 0 && u >= -1e-6 && u <= 1 + 1e-6 && t < bestT) {
      bestT = t;
    }
  }
  return Number.isFinite(bestT) ? bestT : 40;
}
