import { hashString } from "./poisson";

export interface Point {
  x: number;
  y: number;
}

export interface VoronoiSiteInput {
  ticker: string;
  seedX: number; // [0..1]
  seedY: number; // [0..1]
  shares: number;
  referencePrice?: number;
}

export interface VoronoiCell {
  ticker: string;
  shares: number;
  referencePrice: number;
  dormant: boolean;
  site: Point;
  centroid: Point;
  polygon: Point[];
  area: number;
  targetArea: number;
  radius: number;
}

/** Signed shoelace area */
export function polygonArea(poly: Point[]): number {
  if (poly.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    sum += a.x * b.y - b.x * a.y;
  }
  return Math.abs(sum) * 0.5;
}

export function polygonCentroid(poly: Point[]): Point {
  if (poly.length === 0) return { x: 0, y: 0 };
  if (poly.length < 3) {
    const sx = poly.reduce((acc, p) => acc + p.x, 0);
    const sy = poly.reduce((acc, p) => acc + p.y, 0);
    return { x: sx / poly.length, y: sy / poly.length };
  }
  let a2 = 0;
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < poly.length; i++) {
    const p0 = poly[i];
    const p1 = poly[(i + 1) % poly.length];
    const cross = p0.x * p1.y - p1.x * p0.y;
    a2 += cross;
    cx += (p0.x + p1.x) * cross;
    cy += (p0.y + p1.y) * cross;
  }
  if (Math.abs(a2) < 1e-6) {
    const sx = poly.reduce((acc, p) => acc + p.x, 0);
    const sy = poly.reduce((acc, p) => acc + p.y, 0);
    return { x: sx / poly.length, y: sy / poly.length };
  }
  return { x: cx / (3 * a2), y: cy / (3 * a2) };
}

export function pointInPolygon(pt: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].x;
    const yi = poly[i].y;
    const xj = poly[j].x;
    const yj = poly[j].y;
    const intersect =
      yi > pt.y !== yj > pt.y &&
      pt.x < ((xj - xi) * (pt.y - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Clip a convex polygon against half-plane: a*x + b*y <= c */
function clipPolygonHalfPlane(poly: Point[], a: number, b: number, c: number): Point[] {
  if (poly.length === 0) return [];
  const out: Point[] = [];
  const n = poly.length;

  for (let i = 0; i < n; i++) {
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const dCurr = a * curr.x + b * curr.y - c;
    const dNext = a * next.x + b * next.y - c;
    const currInside = dCurr <= 1e-9;
    const nextInside = dNext <= 1e-9;

    if (currInside && nextInside) {
      out.push(next);
    } else if (currInside && !nextInside) {
      const t = dCurr / (dCurr - dNext);
      out.push({
        x: curr.x + t * (next.x - curr.x),
        y: curr.y + t * (next.y - curr.y),
      });
    } else if (!currInside && nextInside) {
      const t = dCurr / (dCurr - dNext);
      out.push({
        x: curr.x + t * (next.x - curr.x),
        y: curr.y + t * (next.y - curr.y),
      });
      out.push(next);
    }
  }
  return out;
}

/**
 * Generate a convex 28-gon organic colony disc centered at (cx, cy) with radius r.
 * Slight deterministic radial harmonics give each colony an organic slime-mold contour
 * while staying convex so half-plane Voronoi clipping is exact and blazing fast.
 */
function buildColonyDisc(
  cx: number,
  cy: number,
  radius: number,
  ticker: string,
  segments = 28
): Point[] {
  const h = hashString(ticker);
  const phase1 = (h & 0xff) * 0.025;
  const phase2 = ((h >> 8) & 0xff) * 0.025;
  const pts: Point[] = [];

  for (let i = 0; i < segments; i++) {
    const ang = (i / segments) * Math.PI * 2;
    // Gentle organic undulation (kept small so polygon remains convex)
    const wobble =
      1 +
      0.045 * Math.sin(ang * 2 + phase1) +
      0.03 * Math.cos(ang * 3 + phase2);
    const r = radius * wobble;
    pts.push({
      x: cx + Math.cos(ang) * r,
      y: cy + Math.sin(ang) * r,
    });
  }
  return pts;
}

/**
 * Compute Slime-Mold Weighted Voronoi territories:
 * - Each holding's target area is scaled against `maxTotalPower` (the peak historical
 *   sum of Shares^0.65 across the full timeline), NOT normalized to 100% on day 1.
 * - Early in history, colonies start small in dark unclaimed soil.
 * - As shares accumulate, colonies expand outward organically like a slime mold.
 * - Wherever two expanding colonies touch, their Voronoi power bisector flattens
 *   cleanly into a glowing melanin barrage zone boundary.
 * - Dormant 0-share holdings shrink to a compact Spore Ring.
 */
export function computeWeightedVoronoi(
  inputs: VoronoiSiteInput[],
  width: number,
  height: number,
  maxTotalPower: number,
  pad = 16
): VoronoiCell[] {
  if (inputs.length === 0 || width <= pad * 2 || height <= pad * 2) return [];

  const innerW = width - pad * 2;
  const innerH = height - pad * 2;
  const totalArea = innerW * innerH;

  // Normalization constant K anchored to peak historical portfolio maturity
  // Target ~94% floor coverage at peak maturity so bubbles feel lush & prominent against the forest floor
  const safeMaxPower = Math.max(1e-4, maxTotalPower);
  const K = (totalArea * 0.94) / safeMaxPower;

  // Build anchored sites with absolute target areas & radii for the current date
  const sites = inputs.map((item) => {
    const dormant = item.shares <= 0.0001;
    const refPrice = item.referencePrice && item.referencePrice > 0 ? item.referencePrice : 1;
    const weightedUnits = item.shares * refPrice;
    const rawArea = dormant ? Math.PI * 36 * 36 : K * Math.pow(weightedUnits, 0.65);
    // Clamp minimum visible sprout size so smaller holdings (e.g. 1–3% weight) stay plump & readable
    const minArea = dormant ? Math.PI * 36 * 36 : Math.PI * 50 * 50;
    const targetArea = Math.max(minArea, rawArea);
    // Boost visual colony radius (1.28x) so 3-way neighbor junctions meet cleanly with zero triangular gaps
    const growthRadius = Math.sqrt(targetArea / Math.PI) * (dormant ? 1.0 : 1.28);
    const anchorX = pad + item.seedX * innerW;
    const anchorY = pad + item.seedY * innerH;

    return {
      ticker: item.ticker,
      shares: item.shares,
      referencePrice: refPrice,
      dormant,
      anchorX,
      anchorY,
      x: anchorX,
      y: anchorY,
      targetArea,
      radius: growthRadius,
      mass: targetArea, // Heavier/denser colonies exert more outward pressure and resist displacement
      // Power diagram weight = r^2 -> exact boundary where two circles of radius r_i, r_j intersect!
      weight: growthRadius * growthRadius,
    };
  });

  // Deterministic mass-weighted soap-bubble relaxation:
  //   - Pushes colliding bubbles apart so a huge holding (e.g. VTI at 66%) can NEVER swallow
  //     a smaller neighbor (e.g. AVUV / VNQ) in the Power Diagram.
  //   - Uses a decaying anchor spring + light cluster cohesion so bubbles stay snugly attached
  //     along shared flat soap-bubble walls without triangular gaps!
  const n = sites.length;
  const iterations = 32;
  for (let iter = 0; iter < iterations; iter++) {
    const dispX = new Float64Array(n);
    const dispY = new Float64Array(n);

    // Compute mass-weighted cluster center for gentle soap-bubble cohesion
    let sumMass = 0;
    let comX = 0;
    let comY = 0;
    for (let i = 0; i < n; i++) {
      sumMass += sites[i].mass;
      comX += sites[i].x * sites[i].mass;
      comY += sites[i].y * sites[i].mass;
    }
    if (sumMass > 0) {
      comX /= sumMass;
      comY /= sumMass;
    }

    for (let i = 0; i < n; i++) {
      const si = sites[i];
      for (let j = i + 1; j < n; j++) {
        const sj = sites[j];
        let dx = sj.x - si.x;
        let dy = sj.y - si.y;
        let dist = Math.hypot(dx, dy);

        // Keep bubbles snugly pressed (~0.84x summed radii) while strictly preventing
        // any giant bubble from swallowing a smaller neighbor!
        const minR = Math.min(si.radius, sj.radius);
        const nonSwallowDist = Math.abs(si.radius - sj.radius) + minR * 0.72;
        const desiredDist = Math.max((si.radius + sj.radius) * 0.84, nonSwallowDist);

        if (dist < desiredDist) {
          if (dist < 1e-4) {
            const ang = ((i * 7 + j * 13) % 360) * (Math.PI / 180);
            dx = Math.cos(ang);
            dy = Math.sin(ang);
            dist = 1;
          }
          const nx = dx / dist;
          const ny = dy / dist;
          const overlap = desiredDist - dist;
          const totalMass = si.mass + sj.mass;
          const pushI = (sj.mass / totalMass) * overlap * 0.48;
          const pushJ = (si.mass / totalMass) * overlap * 0.48;

          dispX[i] -= nx * pushI;
          dispY[i] -= ny * pushI;
          dispX[j] += nx * pushJ;
          dispY[j] += ny * pushJ;
        }
      }
    }

    // Decay anchor spring smoothly while pulling gently toward cluster center so all bubbles
    // stay tightly attached like a real soap-bubble raft with zero gaps!
    const progress = iter / Math.max(1, iterations - 1);
    const springK = 0.08 * (1 - progress);
    const cohesionK = 0.064 * (1 - progress * 0.35);
    for (let i = 0; i < n; i++) {
      const s = sites[i];
      s.x += dispX[i] + (s.anchorX - s.x) * springK + (comX - s.x) * cohesionK;
      s.y += dispY[i] + (s.anchorY - s.y) * springK + (comY - s.y) * cohesionK;
    }
  }

  // Strictly preserve `weight === radius^2` so every touching pair of bubbles intersects along
  // their EXACT geometric chord — 100% watertight soap-bubble walls, zero floating straight edges!
  const cells: VoronoiCell[] = [];
  for (let i = 0; i < n; i++) {
    const si = sites[i];
    let poly = buildColonyDisc(si.x, si.y, si.radius, si.ticker, 28);
    const siSq = si.x * si.x + si.y * si.y - si.radius * si.radius;

    for (let j = 0; j < n; j++) {
      if (i === j || poly.length === 0) continue;
      const sj = sites[j];
      const dist = Math.hypot(sj.x - si.x, sj.y - si.y);
      if (dist > si.radius + sj.radius + 8) continue;

      const sjSq = sj.x * sj.x + sj.y * sj.y - sj.radius * sj.radius;
      const a = 2 * (sj.x - si.x);
      const b = 2 * (sj.y - si.y);
      const c = sjSq - siSq;
      poly = clipPolygonHalfPlane(poly, a, b, c);
    }

    const area = polygonArea(poly);
    const centroid = poly.length >= 3 ? polygonCentroid(poly) : { x: si.x, y: si.y };
    const effectiveRadius = Math.sqrt(Math.max(area, 1) / Math.PI);

    cells.push({
      ticker: si.ticker,
      shares: si.shares,
      referencePrice: si.referencePrice,
      dormant: si.dormant,
      site: { x: si.x, y: si.y },
      centroid,
      polygon: poly,
      area,
      targetArea: si.targetArea,
      radius: effectiveRadius,
    });
  }

  return cells;
}

/**
 * Find the highest-degree interior Voronoi junction (3-way, 4-way, 5-way+, etc.)
 * closest to the mass-weighted Center of Mass of the active colonies.
 *
 * Uses the UNBOUNDED Voronoi diagram of the live site positions so true interior
 * multi-way junctions are always found (even before colonies grow large enough to touch),
 * never falling back to outer-rim 2-circle intersection corners.
 */
function findBestInteriorJunction(cells: VoronoiCell[]): Point | null {
  if (cells.length === 0) return null;

  // Mass-weighted Center of Mass using targetArea (~Shares^0.65)
  let totalMass = 0;
  let comX = 0;
  let comY = 0;
  for (const c of cells) {
    const m = Math.max(1, c.targetArea);
    totalMass += m;
    comX += c.site.x * m;
    comY += c.site.y * m;
  }
  comX /= totalMass;
  comY /= totalMass;

  if (cells.length === 1) {
    return { x: cells[0].site.x + cells[0].radius * 0.85, y: cells[0].site.y };
  }
  if (cells.length === 2) {
    const a = cells[0].site;
    const b = cells[1].site;
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const d = Math.hypot(dx, dy) || 1;
    const off = Math.min(72, Math.max(38, d * 0.48));
    return { x: mx - (dy / d) * off, y: my + (dx / d) * off };
  }

  // Compute unbounded Voronoi cells for all active sites inside a huge box
  const big = 5000;
  const bigBox: Point[] = [
    { x: -big, y: -big },
    { x: big, y: -big },
    { x: big, y: big },
    { x: -big, y: big },
  ];

  const minX = Math.min(...cells.map((c) => c.site.x));
  const maxX = Math.max(...cells.map((c) => c.site.x));
  const minY = Math.min(...cells.map((c) => c.site.y));
  const maxY = Math.max(...cells.map((c) => c.site.y));
  const spanX = Math.max(80, maxX - minX);
  const spanY = Math.max(80, maxY - minY);

  const unboundedPolys: Point[][] = [];
  for (let i = 0; i < cells.length; i++) {
    let poly = bigBox;
    const si = cells[i].site;
    const siSq = si.x * si.x + si.y * si.y;
    for (let j = 0; j < cells.length; j++) {
      if (i === j || poly.length === 0) continue;
      const sj = cells[j].site;
      const sjSq = sj.x * sj.x + sj.y * sj.y;
      poly = clipPolygonHalfPlane(poly, 2 * (sj.x - si.x), 2 * (sj.y - si.y), sjSq - siSq);
    }
    unboundedPolys.push(poly);
  }

  // Merge nearby Voronoi vertices (within 18px) so 4-way, 5-way, 6-way+ junctions combine cleanly
  interface JunctionCluster {
    sumX: number;
    sumY: number;
    count: number;
    tickers: Set<string>;
  }
  const clusters: JunctionCluster[] = [];
  const mergeRadius = 18;

  for (let i = 0; i < cells.length; i++) {
    const ticker = cells[i].ticker;
    for (const pt of unboundedPolys[i]) {
      // Ignore vertices on the outer synthetic bounding box
      if (Math.abs(pt.x) > big * 0.8 || Math.abs(pt.y) > big * 0.8) continue;
      // Keep strictly inside or very near the active colony bounding hull
      if (
        pt.x < minX - spanX * 0.15 ||
        pt.x > maxX + spanX * 0.15 ||
        pt.y < minY - spanY * 0.15 ||
        pt.y > maxY + spanY * 0.15
      ) {
        continue;
      }

      let found: JunctionCluster | null = null;
      for (const cl of clusters) {
        const cx = cl.sumX / cl.count;
        const cy = cl.sumY / cl.count;
        if (Math.hypot(pt.x - cx, pt.y - cy) <= mergeRadius) {
          found = cl;
          break;
        }
      }
      if (found) {
        found.sumX += pt.x;
        found.sumY += pt.y;
        found.count += 1;
        found.tickers.add(ticker);
      } else {
        clusters.push({
          sumX: pt.x,
          sumY: pt.y,
          count: 1,
          tickers: new Set([ticker]),
        });
      }
    }
  }

  // Keep true multi-way junctions (>= 3 cells meeting)
  const multiWay = clusters
    .filter((cl) => cl.tickers.size >= 3)
    .map((cl) => {
      const x = cl.sumX / cl.count;
      const y = cl.sumY / cl.count;
      return {
        x,
        y,
        degree: cl.tickers.size,
        distToCom: Math.hypot(x - comX, y - comY),
      };
    });

  if (multiWay.length > 0) {
    // Prioritize highest junction degree (most surrounding holdings meeting at that vertex),
    // and among junctions of the highest degree, pick the one closest to the Center of Mass!
    const maxDegree = Math.max(...multiWay.map((j) => j.degree));
    const topDegree = multiWay.filter((j) => j.degree === maxDegree);
    topDegree.sort((a, b) => a.distToCom - b.distToCom);
    return { x: topDegree[0].x, y: topDegree[0].y };
  }

  // Fallback: exact mass-weighted Center of Mass itself
  return { x: comX, y: comY };
}

/**
 * Chronologically compute normalized birth anchors [0..1] for every holding:
 * - Initial holdings on the first date use their stored seed coordinates.
 * - Whenever a new holding first appears on a later date, we evaluate the LIVE displaced
 *   Voronoi colonies right before it arrives and seed the newcomer directly at the
 *   3-way Voronoi vertex closest to the mass-weighted Center of Mass!
 */
export function computeChronologicalAnchors(
  dates: string[],
  holdingsByDate: Record<string, Record<string, number>>,
  fallbackSeeds: Record<string, { seed_x: number; seed_y: number; reference_price?: number }>,
  maxTotalPower: number,
  refWidth = 1200,
  refHeight = 700,
  pad = 14
): Record<string, { seedX: number; seedY: number }> {
  const innerW = refWidth - pad * 2;
  const innerH = refHeight - pad * 2;
  const anchors: Record<string, { seedX: number; seedY: number }> = {};
  const seen = new Set<string>();

  for (let dIdx = 0; dIdx < dates.length; dIdx++) {
    const d = dates[dIdx];
    const dayMap = holdingsByDate[d] ?? {};
    const activeTickers = Object.keys(dayMap)
      .filter((t) => dayMap[t] > 0.0001 && Boolean(fallbackSeeds[t]))
      .sort();

    const newcomers = activeTickers.filter((t) => !seen.has(t));
    if (newcomers.length === 0) continue;

    if (seen.size === 0) {
      // First date: seed initial holdings cleanly from their stored anchors
      for (const t of newcomers) {
        anchors[t] = { seedX: fallbackSeeds[t].seed_x, seedY: fallbackSeeds[t].seed_y };
        seen.add(t);
      }
      continue;
    }

    // For each newcomer arriving on this date, compute the live displaced Voronoi layout
    // of all already-active colonies and drop the newcomer onto the centermost 3-way vertex!
    const prevDate = dates[Math.max(0, dIdx - 1)];
    const prevMap = holdingsByDate[prevDate] ?? dayMap;

    for (const t of newcomers) {
      const existingInputs: VoronoiSiteInput[] = Array.from(seen)
        .filter((et) => (prevMap[et] ?? dayMap[et] ?? 0) > 0.0001)
        .map((et) => ({
          ticker: et,
          seedX: anchors[et].seedX,
          seedY: anchors[et].seedY,
          shares: prevMap[et] ?? dayMap[et] ?? 0,
          referencePrice: fallbackSeeds[et]?.reference_price ?? 1,
        }));

      if (existingInputs.length > 0) {
        const liveCells = computeWeightedVoronoi(
          existingInputs,
          refWidth,
          refHeight,
          maxTotalPower,
          pad
        );
        const junctionPt = findBestInteriorJunction(liveCells);
        if (junctionPt) {
          anchors[t] = {
            seedX: (junctionPt.x - pad) / innerW,
            seedY: (junctionPt.y - pad) / innerH,
          };
          seen.add(t);
          continue;
        }
      }

      anchors[t] = { seedX: fallbackSeeds[t].seed_x, seedY: fallbackSeeds[t].seed_y };
      seen.add(t);
    }
  }

  return anchors;
}

/** Inset a convex polygon slightly toward its centroid to create glowing melanin barrage borders */
export function insetPolygon(poly: Point[], centroid: Point, insetPx: number): Point[] {
  return poly.map((p) => {
    const dx = centroid.x - p.x;
    const dy = centroid.y - p.y;
    const len = Math.hypot(dx, dy);
    if (len < 1e-4) return p;
    const step = Math.min(insetPx, len * 0.25);
    return {
      x: p.x + (dx / len) * step,
      y: p.y + (dy / len) * step,
    };
  });
}
