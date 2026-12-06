/**
 * Modular 32-Bit Infinite Forest Floor Tile Engine (Day & Night)
 *
 * Uses 1 seamless 256x256 velvety moss base tile + 10 overlapping 320x320 RGBA
 * organic patches (lush moss, fallen leaves, twigs, ferns, decaying hollow logs, mossy stumps)
 * stamped on a deterministically jittered staggered grid in world coordinates.
 *
 * Orientation rule: HORIZONTAL FLIP ONLY (no rotation, no vertical flip) so
 * directional lighting and shadows stay consistent across all logs, stumps, and leaves.
 */

export type ThemeMode = "day" | "night";

const BASE_SIZE = 200;
const PATCH_SIZE = 250;
const STEP_X = 175;
const STEP_Y = 160;
const TILE_COUNT = 10;

// Weighted pool (64 slots):
//   - Calm lush moss tiles (0..3): ~72% (46/64)
//   - Ferns (4..5):                ~12.5% (8/64)
//   - Decaying hollow logs (6..7): ~12.5% (8/64)
//   - Rare mossy tree stumps (8..9): ~3.1% (2/64)
const WEIGHTED_POOL = [
  0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0,
  1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1,
  2, 2, 2, 2, 2, 2, 2, 2, 2, 2, 2,
  3, 3, 3, 3, 3, 3, 3, 3, 3, 3, 3,
  4, 4, 4, 4, 5, 5, 5, 5,
  6, 6, 6, 6, 7, 7, 7, 7,
  8, 9,
];

interface ThemeTileSet {
  base: HTMLImageElement | null;
  patches: (HTMLImageElement | null)[];
}

const tileSets: Record<ThemeMode, ThemeTileSet> = {
  day: { base: null, patches: new Array(TILE_COUNT).fill(null) },
  night: { base: null, patches: new Array(TILE_COUNT).fill(null) },
};

const SOIL_PROP_COUNT = 12;
const soilProps: Record<ThemeMode, (HTMLImageElement | null)[]> = {
  day: new Array(SOIL_PROP_COUNT).fill(null),
  night: new Array(SOIL_PROP_COUNT).fill(null),
};

const listeners = new Set<() => void>();
let preloadStarted = false;

export function subscribeForestTilesLoaded(cb: () => void): () => void {
  listeners.add(cb);
  ensurePreloaded();
  return () => {
    listeners.delete(cb);
  };
}

function notifyListeners(): void {
  for (const cb of listeners) cb();
}

function ensurePreloaded(): void {
  if (preloadStarted) return;
  preloadStarted = true;

  const modes: ThemeMode[] = ["day", "night"];
  for (const mode of modes) {
    const base = import.meta.env.BASE_URL;
    const baseImg = new Image();
    baseImg.decoding = "async";
    baseImg.onload = () => {
      tileSets[mode].base = baseImg;
      notifyListeners();
    };
    baseImg.src = `${base}tiles/${mode}/base_moss.png`;

    for (let i = 0; i < TILE_COUNT; i++) {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => {
        tileSets[mode].patches[i] = img;
        notifyListeners();
      };
      img.src = `${base}tiles/${mode}/tile_${i}.png`;
    }
    for (let i = 0; i < SOIL_PROP_COUNT; i++) {
      const pImg = new Image();
      pImg.decoding = "async";
      pImg.onload = () => {
        soilProps[mode][i] = pImg;
        notifyListeners();
      };
      pImg.src = `${base}tiles/soil/props_${mode}/prop_${i}.png`;
    }
  }
}

/** Deterministic 32-bit integer hash for infinite world grid coordinates. */
function hash2d(gx: number, gy: number): number {
  let h = (Math.imul(gx, 374761393) + Math.imul(gy, 668265263)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177) >>> 0;
  return (h ^ (h >>> 16)) >>> 0;
}

/**
 * Pure deterministic patch index for cell (gx, gy) that spaces fern/log
 * accents (indices 4..7) so two accents never clump on immediately adjacent cells.
 */
function pickPatchIndex(gx: number, gy: number): number {
  const h = hash2d(gx + 103, gy + 211);
  const candidate = WEIGHTED_POOL[h % WEIGHTED_POOL.length];
  if (candidate < 4) return candidate;

  // Check if left or upper neighbor would also pick an accent tile
  const leftRaw = WEIGHTED_POOL[hash2d(gx + 102, gy + 211) % WEIGHTED_POOL.length];
  const upRaw = WEIGHTED_POOL[hash2d(gx + 103, gy + 210) % WEIGHTED_POOL.length];
  if (leftRaw >= 4 || upRaw >= 4) {
    return (h >>> 3) % 4;
  }
  return candidate;
}

export interface FloorCamera {
  x: number;
  y: number;
  scale: number;
}

/**
 * Draw the infinite, borderless 32-bit mossy forest floor into `ctx`
 * (expects `ctx` to already have the world camera transform applied!).
 */
export function drawInfiniteForestFloor(
  ctx: CanvasRenderingContext2D,
  theme: ThemeMode,
  viewWidth: number,
  viewHeight: number,
  camera: FloorCamera
): void {
  ensurePreloaded();
  const set = tileSets[theme];

  // Visible world-space bounds
  const minX = -camera.x / camera.scale;
  const minY = -camera.y / camera.scale;
  const maxX = (viewWidth - camera.x) / camera.scale;
  const maxY = (viewHeight - camera.y) / camera.scale;

  ctx.save();
  ctx.imageSmoothingEnabled = false;

  // 1. Tile seamless mossy base across visible world bounds
  if (set.base) {
    const startBX = Math.floor(minX / BASE_SIZE);
    const endBX = Math.ceil(maxX / BASE_SIZE);
    const startBY = Math.floor(minY / BASE_SIZE);
    const endBY = Math.ceil(maxY / BASE_SIZE);
    for (let by = startBY; by <= endBY; by++) {
      for (let bx = startBX; bx <= endBX; bx++) {
        ctx.drawImage(set.base, bx * BASE_SIZE, by * BASE_SIZE, BASE_SIZE, BASE_SIZE);
      }
    }
  } else {
    ctx.fillStyle = theme === "day" ? "#263616" : "#0b1519";
    ctx.fillRect(minX - 2, minY - 2, maxX - minX + 4, maxY - minY + 4);
  }

  // 2. Stamp overlapping organic 32-bit patches on a staggered jittered grid
  //    Horizontal flip ONLY (no rotation, no vertical flip)
  const pad = PATCH_SIZE;
  const startGY = Math.floor((minY - pad) / STEP_Y);
  const endGY = Math.ceil((maxY + pad) / STEP_Y);
  const startGX = Math.floor((minX - pad) / STEP_X) - 1;
  const endGX = Math.ceil((maxX + pad) / STEP_X) + 1;

  for (let gy = startGY; gy <= endGY; gy++) {
    const rowOffset = (gy & 1) !== 0 ? STEP_X * 0.5 : 0;
    for (let gx = startGX; gx <= endGX; gx++) {
      const idx = pickPatchIndex(gx, gy);
      const patch = set.patches[idx];
      if (!patch) continue;

      const h = hash2d(gx + 103, gy + 211);
      const flipX = ((h >>> 8) & 1) === 1;
      const jx = ((h >>> 13) % 45) - 22;
      const jy = ((h >>> 19) % 45) - 22;

      const cx = gx * STEP_X + rowOffset + jx;
      const cy = gy * STEP_Y + jy;

      if (flipX) {
        ctx.save();
        ctx.translate(cx, cy);
        ctx.scale(-1, 1);
        ctx.drawImage(patch, -PATCH_SIZE / 2, -PATCH_SIZE / 2, PATCH_SIZE, PATCH_SIZE);
        ctx.restore();
      } else {
        ctx.drawImage(patch, cx - PATCH_SIZE / 2, cy - PATCH_SIZE / 2, PATCH_SIZE, PATCH_SIZE);
      }
    }
  }

  // 3. Subtle world-locked golden-hour canopy sunlight dapple in Day Mode
  if (theme === "day") {
    const dappleStep = 360;
    const dStartX = Math.floor((minX - dappleStep) / dappleStep);
    const dEndX = Math.ceil((maxX + dappleStep) / dappleStep);
    const dStartY = Math.floor((minY - dappleStep) / dappleStep);
    const dEndY = Math.ceil((maxY + dappleStep) / dappleStep);

    for (let dy = dStartY; dy <= dEndY; dy++) {
      for (let dx = dStartX; dx <= dEndX; dx++) {
        const h = hash2d(dx + 509, dy + 827);
        if ((h & 3) === 0) continue; // ~75% of cells get a gentle sun shaft patch
        const sx = dx * dappleStep + ((h >>> 4) % 240);
        const sy = dy * dappleStep + ((h >>> 12) % 240);
        const radius = 140 + ((h >>> 20) % 130);
        const grad = ctx.createRadialGradient(sx, sy, 8, sx, sy, radius);
        grad.addColorStop(0, "rgba(255, 224, 134, 0.14)");
        grad.addColorStop(0.55, "rgba(255, 210, 110, 0.06)");
        grad.addColorStop(1, "rgba(255, 200, 95, 0)");
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(sx, sy, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }

  ctx.restore();
}

export interface SoilStratumBand {
  yStart: number;
  yEnd: number;
}

/**
 * Concept-art 32-bit subterranean earth strata cutaway renderer:
 *   - Progressive depth-graded earth strata (warm chestnut/ochre -> deep walnut in Day,
 *     cool moonlit slate-peat -> deep abyssal peat in Night).
 *   - Organic stepped pixel-art wavy geological seams between every stratum band.
 *   - Crisp, horizontally-settled 32-bit pixel-art pebbles, river stones, and clay flecks
 *     anchored in world-soil coordinates so they scroll smoothly with `soilScrollTop`.
 */
export function drawSoilCutawayStrata(
  ctx: CanvasRenderingContext2D,
  theme: ThemeMode,
  left: number,
  top: number,
  width: number,
  height: number,
  scrollTop: number,
  bands: SoilStratumBand[]
): void {
  const isNight = theme === "night";

  // Progressive depth earth palette (top -> bottom) matching the concept art
  const dayRamp = [
    { fill: "#4e321b", seam: "#382211", clay: "#6a4728", stone: "#7c7369", stoneHi: "#9b9184" },
    { fill: "#462c17", seam: "#311e0f", clay: "#603e22", stone: "#726a61", stoneHi: "#8f8579" },
    { fill: "#3d2614", seam: "#2a190c", clay: "#55361d", stone: "#686058", stoneHi: "#847b70" },
    { fill: "#342011", seam: "#231409", clay: "#4a2f18", stone: "#5e5750", stoneHi: "#787067" },
    { fill: "#2c1b0e", seam: "#1d1107", clay: "#402814", stone: "#544e48", stoneHi: "#6d665e" },
    { fill: "#24160b", seam: "#170d05", clay: "#362111", stone: "#4a4540", stoneHi: "#625b54" },
    { fill: "#1e1209", seam: "#130a04", clay: "#2e1c0e", stone: "#423d39", stoneHi: "#58524c" },
  ];
  const nightRamp = [
    { fill: "#162330", seam: "#0e1822", clay: "#213344", stone: "#4a5c6c", stoneHi: "#687e92" },
    { fill: "#131f2b", seam: "#0c151e", clay: "#1d2d3d", stone: "#425363", stoneHi: "#5e7488" },
    { fill: "#101b26", seam: "#0a121a", clay: "#192836", stone: "#3b4b5a", stoneHi: "#556a7d" },
    { fill: "#0e1721", seam: "#080f16", clay: "#162330", stone: "#344351", stoneHi: "#4c6072" },
    { fill: "#0b131c", seam: "#060b11", clay: "#121e29", stone: "#2e3b48", stoneHi: "#445667" },
    { fill: "#091018", seam: "#05090e", clay: "#0f1923", stone: "#283440", stoneHi: "#3c4d5d" },
    { fill: "#080d14", seam: "#04070b", clay: "#0d161f", stone: "#242f3a", stoneHi: "#364655" },
  ];
  const ramp = isNight ? nightRamp : dayRamp;

  // Deterministic stepped pixel-art organic wave for stratum boundary `seamIdx`
  const pixelStep = 4;
  const seamOffsetY = (xLocal: number, seamIdx: number): number => {
    const qx = Math.floor(xLocal / pixelStep) * pixelStep;
    const p1 = seamIdx * 2.13 + 0.7;
    const p2 = seamIdx * 3.71 + 1.4;
    const raw =
      Math.sin(qx * 0.014 + p1) * 2.4 +
      Math.cos(qx * 0.037 + p2) * 1.4 +
      Math.sin(qx * 0.082 - p1) * 0.7;
    return Math.round(raw / 2) * 2;
  };

  ctx.save();
  ctx.beginPath();
  ctx.rect(left, top, width, height);
  ctx.clip();

  // Base fill
  ctx.fillStyle = ramp[ramp.length - 1].fill;
  ctx.fillRect(left, top, width, height);

  // 1. Draw each stepped geological stratum band
  const totalBands = Math.max(1, bands.length);
  for (let idx = 0; idx < bands.length; idx++) {
    const band = bands[idx];
    const yTop = top + band.yStart - scrollTop;
    const yBot = top + band.yEnd - scrollTop;
    if (yBot < top - 12 || yTop > top + height + 12) continue;

    const depthFrac = totalBands <= 1 ? 0 : idx / (totalBands - 1);
    const palIdx = Math.min(ramp.length - 1, Math.round(depthFrac * (ramp.length - 1)));
    const pal = ramp[palIdx];

    // Trace stepped organic polygon from top seam down to bottom seam
    ctx.beginPath();
    if (idx === 0) {
      ctx.moveTo(left, yTop);
      ctx.lineTo(left + width, yTop);
    } else {
      for (let lx = 0; lx <= width + pixelStep; lx += pixelStep) {
        const x = left + Math.min(width, lx);
        const y = yTop + seamOffsetY(lx, idx);
        if (lx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    const bottomY = idx === bands.length - 1 ? Math.max(yBot, top + height + 8) : yBot + 6;
    ctx.lineTo(left + width, bottomY);
    ctx.lineTo(left, bottomY);
    ctx.closePath();
    ctx.fillStyle = pal.fill;
    ctx.fill();

    // Crisp 32-bit dark sediment lip along the stepped seam boundary (like the concept art!)
    if (idx > 0) {
      ctx.strokeStyle = pal.seam;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      for (let lx = 0; lx <= width + pixelStep; lx += pixelStep) {
        const x = left + Math.min(width, lx);
        const y = yTop + seamOffsetY(lx, idx);
        if (lx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }
  }

  // 2. Scatter hand-crafted 32-bit illustrated stones, clay clods, twigs & buried acorns in world-soil space
  ensurePreloaded();
  const propSet = soilProps[theme];
  // Weighted pool: stones (0..3) & clay clods (4..7) common, gravel cluster (10) moderate, twigs (8..9) & acorn (11) rarer
  const propPool = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 10, 10, 8, 9, 11];
  const cellW = 104;
  const cellH = 68;
  const startRow = Math.floor((scrollTop - 28) / cellH);
  const endRow = Math.ceil((scrollTop + height + 28) / cellH);
  const cols = Math.ceil(width / cellW) + 1;

  ctx.imageSmoothingEnabled = false;
  for (let gy = startRow; gy <= endRow; gy++) {
    for (let gx = 0; gx < cols; gx++) {
      const h = hash2d(gx + 409, gy + 911);
      // ~55% of cells get a prop or tiny speck so the earth stays calm & natural like the concept art
      const roll = h % 20;
      if (roll >= 11) continue;

      const worldY = gy * cellH + ((h >>> 4) % (cellH - 18)) + 9;
      const drawY = top + worldY - scrollTop;
      if (drawY < top - 24 || drawY > top + height + 24) continue;
      const drawX = left + gx * cellW + ((h >>> 11) % (cellW - 22)) + 11;

      const approxFrac = Math.max(
        0,
        Math.min(1, worldY / Math.max(200, bands[bands.length - 1]?.yEnd ?? height))
      );
      const pal = ramp[Math.min(ramp.length - 1, Math.round(approxFrac * (ramp.length - 1)))];

      if (roll < 7) {
        // Real 32-bit illustrated stone, clay clod, twig, or buried acorn sprite
        const propIdx = propPool[(h >>> 15) % propPool.length];
        const sprite = propSet[propIdx];
        if (!sprite) continue;

        const isTwigOrAcorn = propIdx === 8 || propIdx === 9 || propIdx === 11;
        const sizePx = isTwigOrAcorn
          ? 18 + ((h >>> 20) % 9)
          : 11 + ((h >>> 20) % 10);
        const flipX = ((h >>> 25) & 1) === 1;
        // Slightly dimmer deeper underground so props settle naturally into darker subsoil
        const depthAlpha = (isNight ? 0.78 : 0.86) - approxFrac * 0.24;

        ctx.save();
        ctx.globalAlpha = Math.max(0.42, depthAlpha);
        ctx.translate(Math.round(drawX), Math.round(drawY));
        if (flipX) ctx.scale(-1, 1);
        ctx.drawImage(sprite, -sizePx * 0.5, -sizePx * 0.5, sizePx, sizePx);
        ctx.restore();
      } else {
        // Tiny 2px mineral/soil fleck
        const qx = Math.round(drawX / 2) * 2;
        const qy = Math.round(drawY / 2) * 2;
        ctx.fillStyle = roll % 2 === 0 ? pal.clay : pal.seam;
        ctx.fillRect(qx, qy, 2, 2);
      }
    }
  }

  ctx.restore();
}

/**
 * Fill a clipped 2.5D topsoil turf strip with our preloaded 32-bit mossy
 * forest floor tiles (foreshortened slightly in Y for 2.5D depth).
 */
export function drawMossyTurfTexture(
  ctx: CanvasRenderingContext2D,
  theme: ThemeMode,
  left: number,
  top: number,
  width: number,
  height: number
): void {
  ensurePreloaded();
  const set = tileSets[theme];
  ctx.save();
  ctx.imageSmoothingEnabled = false;

  if (set.base) {
    const bw = 200;
    const bh = 120; // Foreshortened vertically for 2.5D perspective
    for (let x = left; x < left + width; x += bw) {
      ctx.drawImage(set.base, x, top, bw, Math.max(height, bh));
    }
    // Stamp calm lush moss patches (0..3) across the turf strip for rich leaves/twigs/moss texture
    const pw = 220;
    const ph = 110;
    let i = 0;
    for (let x = left - 30; x < left + width + 40; x += 155) {
      const patch = set.patches[i % 4];
      if (patch) {
        if ((i & 1) === 1) {
          ctx.save();
          ctx.translate(x + pw * 0.5, top + height * 0.5);
          ctx.scale(-1, 1);
          ctx.drawImage(patch, -pw * 0.5, -ph * 0.5, pw, ph);
          ctx.restore();
        } else {
          ctx.drawImage(patch, x, top - 16, pw, ph);
        }
      }
      i++;
    }
  } else {
    ctx.fillStyle = theme === "day" ? "#2e441c" : "#0f2222";
    ctx.fillRect(left, top, width, height);
  }

  ctx.restore();
}
