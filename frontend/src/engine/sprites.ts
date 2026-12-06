import type { MorphologyId, Palette } from "../types/substrate";

/**
 * 32-Bit Anatomical-Masked Sprite Loader & Two-Tone Tinter
 *
 * Each 96x96 PNG in `/sprites/<MORPHOLOGY>.png` encodes:
 *   R = exact 32-bit grayscale luminance (0..255)
 *   G = curved anatomical secondary-color mask (0..255)
 *   B = curved anatomical warm-stem mask (0..255)
 *   A = crisp transparent silhouette
 *
 * This guarantees smooth, pixel-exact two-tone coloring following every cap rim,
 * gill crescent, droplet, and stem with zero hard horizontal cut lines.
 */

const ALL_MORPHOLOGIES: MorphologyId[] = [
  "AGARIC",
  "CHANTERELLE",
  "BRACKET",
  "CORAL",
  "MOREL",
  "PUFFBALL",
  "BOLETE",
  "INKCAP",
  "OYSTER",
  "PARASOL",
];

const SPRITE_SIZE = 96;

type SpriteKey = `${MorphologyId}:${0 | 1 | 2}`;

const loadedImages = new Map<SpriteKey, HTMLImageElement>();
const tintedCache = new Map<string, HTMLCanvasElement>();
const listeners = new Set<() => void>();
let preloadStarted = false;

export function subscribeSpritesLoaded(cb: () => void): () => void {
  listeners.add(cb);
  ensurePreloaded();
  return () => {
    listeners.delete(cb);
  };
}

function spriteUrl(morph: MorphologyId, variant: 0 | 1 | 2): string {
  const base = import.meta.env.BASE_URL;
  if (variant === 0) return `${base}sprites/${morph}.png`;
  return `${base}sprites/${morph}_v${variant}.png`;
}

function ensurePreloaded(): void {
  if (preloadStarted) return;
  preloadStarted = true;

  const variants: (0 | 1 | 2)[] = [0, 1, 2];
  for (const morph of ALL_MORPHOLOGIES) {
    for (const variant of variants) {
      const img = new Image();
      img.decoding = "async";
      const sKey: SpriteKey = `${morph}:${variant}`;
      img.onload = () => {
        loadedImages.set(sKey, img);
        for (const k of Array.from(tintedCache.keys())) {
          if (k.startsWith(`${morph}:`)) tintedCache.delete(k);
        }
        for (const cb of listeners) cb();
      };
      img.src = spriteUrl(morph, variant);
    }
  }
}

type RGB = [number, number, number];

function hexToRgb(hex: string): RGB {
  const clean = hex.replace("#", "");
  const n = parseInt(clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function lerpRgb(a: RGB, b: RGB, t: number): RGB {
  const f = Math.max(0, Math.min(1, t));
  return [
    Math.round(a[0] + (b[0] - a[0]) * f),
    Math.round(a[1] + (b[1] - a[1]) * f),
    Math.round(a[2] + (b[2] - a[2]) * f),
  ];
}

function shadeHue(base: RGB, highlight: RGB, shadow: RGB, lum: number): RGB {
  if (lum < 0.14) {
    return lerpRgb(shadow, base, (lum / 0.14) * 0.35);
  }
  if (lum < 0.62) {
    const t = (lum - 0.14) / 0.48;
    return lerpRgb(lerpRgb(shadow, base, 0.32), base, t);
  }
  const t = (lum - 0.62) / 0.38;
  return lerpRgb(base, highlight, t * 0.82);
}

/**
 * Render (or retrieve cached) 96x96 two-tone 32-bit sprite canvas for a holding.
 * Uses 3 distinct hand-crafted growth variants per species:
 *   0 = classic specimen, 1 = young/twin/leaning cluster, 2 = mature/full specimen.
 */
export function getMushroomSprite(
  morphology: MorphologyId,
  palette: Palette,
  variant: 0 | 1 | 2
): HTMLCanvasElement {
  ensurePreloaded();

  const key = `${morphology}:${palette.id}:${variant}`;
  const cached = tintedCache.get(key);
  if (cached) return cached;

  const canvas = document.createElement("canvas");
  canvas.width = SPRITE_SIZE;
  canvas.height = SPRITE_SIZE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return canvas;

  const baseImg = loadedImages.get(`${morphology}:${variant}`) ?? loadedImages.get(`${morphology}:0`);
  if (!baseImg) {
    ctx.fillStyle = palette.primary;
    ctx.globalAlpha = 0.4;
    ctx.beginPath();
    ctx.arc(SPRITE_SIZE / 2, SPRITE_SIZE * 0.65, 10, 0, Math.PI * 2);
    ctx.fill();
    return canvas;
  }

  ctx.save();
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(baseImg, 0, 0, SPRITE_SIZE, SPRITE_SIZE);
  ctx.restore();

  const imgData = ctx.getImageData(0, 0, SPRITE_SIZE, SPRITE_SIZE);
  const data = imgData.data;

  const cShadow: RGB = [11, 14, 20];
  const cPrimary = hexToRgb(palette.primary);
  const cSecondary = hexToRgb(palette.secondary);
  const cAccent = hexToRgb(palette.accent);
  const cStem: RGB = [226, 217, 198];
  const cStemHi: RGB = [250, 245, 234];

  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) continue;

    // Decode packed channels: R = luminance, G = secondary mask, B = warm-stem mask
    const lum = data[i] / 255;
    const secWeight = data[i + 1] / 255;
    const stemWeight = data[i + 2] / 255;

    const coloredBase = lerpRgb(cPrimary, cSecondary, secWeight);
    const coloredHi = lerpRgb(cAccent, lerpRgb(cSecondary, [255, 255, 255], 0.55), secWeight);

    const finalBase = stemWeight > 0 ? lerpRgb(coloredBase, cStem, stemWeight) : coloredBase;
    const finalHi = stemWeight > 0 ? lerpRgb(coloredHi, cStemHi, stemWeight) : coloredHi;

    const [r, g, b] = shadeHue(finalBase, finalHi, cShadow, lum);
    data[i] = r;
    data[i + 1] = g;
    data[i + 2] = b;
  }

  ctx.putImageData(imgData, 0, 0);
  tintedCache.set(key, canvas);
  return canvas;
}
