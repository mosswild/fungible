# The Substrate Network — Woodland Visual Refresh Plan & Mockups

> **Status:** **COMPLETE ✅** — All Day & Night Forest Floor tiles (including rare mossy tree stumps), 30 hand-crafted 32-bit mushroom growth variants, 2.5D evergreen backdrops + mossy woodland knoll, dynamic atmospheric lighting/particles, and stepped geological soil strata with 16-bit subterranean inclusions are built and live!

---

## 1. Approved Aesthetic Direction

### Day / Night Mode Toggle
Add a **Day / Night** toggle in the top bar (persisted in `localStorage`) affecting both the **Top-Down Forest Floor** and **2.5D Ant-Farm** views:

- **Day Mode — Warmer Twilight Pacific Northwest Woodland**
  - Based on the **Twilight PNW** mockup (`./mockups/twilight_pnw_25d.jpg`), keeping its misty evergreen tree silhouettes and cohesive mood close to the Night Mode aesthetic, **warmed up slightly** (warmer atmospheric mist, softer sunlit mossy greens, richer warm-brown earth strata, natural un-glowing mushroom tones).
- **Night Mode — Bioluminescent Deep-Forest Night**
  - Based on `./mockups/bioluminescent_night_25d.jpg`: midnight-teal misty evergreens, drifting spore dust, dark peat/slate soil strata, and luminous bioluminescent mycelium & cap highlights.

### Top-Down Infinite Forest Floor *(Approved — Production Assets Ready)*
- **Texture target:** Lush **~80% velvety moss** Pacific Northwest woodland floor with small dark-umber soil peeks, fallen autumn leaves, twigs, dark-emerald ferns, and decaying hollow mossy logs.
- **Modular Overlapping-Tile Infinite Floor (No Hard Borders):**
  - **Assets:** `frontend/public/tiles/{day,night}/base_moss.png` (`256×256` seamless velvety moss base) + `tile_0.png`..`tile_7.png` (`320×320` RGBA organic-edged patches: `0..3` lush moss/leaves/twigs, `4..5` ferns, `6..7` decaying hollow mossy logs).
  - **Placement & Transform Rule:** Deterministically stamp patches on a staggered jittered grid (`stepX = 224`, `stepY = 204`, jitter `±22px`) with weighted selection (~62% calm moss tiles `0..3`, ~19% ferns `4..5`, ~19% decaying logs `6..7`, spacing accents apart from neighbors).
  - **Orientation Constraint:** **Horizontal flip ONLY (`scale(-1, 1)`) — DO NOT rotate or flip vertically**, so directional lighting and shadows remain consistent across all logs, leaves, and moss highlights.
  - **Day vs. Night:** Day Mode uses warm golden-hour sunlit moss + subtle golden canopy dapple; Night Mode shifts the exact same tiles into deep moonlit pine-teal with bioluminescent colony underglow and luminous mycelial seams.

### 32-Bit Species Growth Variants
- Generate **2–3 distinct growth/orientation variants per species** across all 10 morphologies (`AGARIC`, `CHANTERELLE`, `BRACKET`, `CORAL`, `MOREL`, `PUFFBALL`, `BOLETE`, `INKCAP`, `OYSTER`, `PARASOL` → 20–30 sprites total).
- Examples per species: *young bud / small cluster*, *leaning mid-growth specimen*, and *full mature specimen*, all encoded into the existing `96×96` RGBA anatomical mask format (`R=lum`, `G=secondary mask`, `B=warm-stem mask`, `A=alpha`) in `frontend/public/sprites/` so all 12 palettes continue to tint seamlessly.

---

## 2. Reference Mockups

### A. Approved 2.5D References

#### 1. Twilight Pacific Northwest Woodland — **Day Mode Base (make slightly warmer)**
![Twilight PNW 2.5D Mockup](./mockups/twilight_pnw_25d.jpg)

#### 2. Bioluminescent Deep-Forest Night — **Night Mode Target**
![Bioluminescent Night 2.5D Mockup](./mockups/bioluminescent_night_25d.jpg)

#### 3. Golden-Hour Storybook Forest — **Warmth Reference Only**
Useful for borrowing a touch of warm moss/soil tone into Day Mode, while keeping Twilight PNW's darker, moodier silhouette composition.
![Golden-Hour 2.5D Mockup](./mockups/golden_hour_25d.jpg)

---

### B. Top-Down Forest Floor References

#### 4. Organic Woodland Floor — **Target Texture & Detail Style (Remove Hard Bordering)**
Love the rich 32-bit illustrated forest floor texture, ferns, twigs, and organic moss/soil look — needs to be reworked **without** the outer framing/hard bordering so infinite Voronoi growth works naturally.
![Organic Woodland Top-Down Floor Reference](./mockups/organic_woodland_floor_ref.jpg)

#### 4b. Approved Modular Forest Floor Tiles & Genuinely Tiled Day/Night Previews
8 lush ~80%-moss modular tiles (`frontend/public/tiles/{day,night}/`) using horizontal-flip-only transforms (no rotation or vertical flip):

![Approved Day Mode Infinite Mossy Forest Floor](./mockups/forest_tiles_preview_day.png)
![Approved Night Mode Bioluminescent Mossy Forest Floor](./mockups/forest_tiles_preview_night.png)
![All 8 Modular Forest Floor Tiles (Day & Night)](./mockups/forest_tiles_sheet.png)

#### 5. Rejected Procedural Top-Down Attempts (Do Not Use This Ground Style)
These were rendered procedurally with Python/PIL while image-gen quota was exhausted. Kept here as a "what to avoid" reference: the procedural ground looks too soft/blobby compared to the crisp illustrated 32-bit floor in `#4`.

![Rejected Procedural Day Floor](./mockups/topdown_procedural_day_rejected.png)
![Rejected Procedural Night Floor](./mockups/topdown_procedural_night_rejected.png)

---

## 3. Implementation & Asset Roadmap

1. **Modular Forest Floor Tiles & Day/Night Top-Down Map — DONE ✅**
   - 8 lush ~80%-moss modular tiles + seamless moss base saved in `frontend/public/tiles/{day,night}/` (Day = warm golden PNW moss; Night = moonlit deep-forest teal).
   - Confirmed tiling rule: **horizontal flip only** (no rotation, no vertical flip).
   - Implemented Day/Night toggle (`App.tsx`, `styles.css`), infinite tiled mossy floor (`forestTiles.ts`), tightly packed sleek glowing soap-bubble territories in each holding's primary color (`ForestFloor.tsx`), expanding clearing spotlight (Day = sunlit clearing → wide tree-shade margin → deep pine-emerald canopy shadow; Night = firefly clearing → twilight margin → midnight-indigo darkness), and live animated Night Mode fireflies.
2. **Generate Remaining Production Art Assets — DONE ✅**
   - ~~**2–3 growth/orientation variants for each of the 10 mushroom species**~~ — **DONE ✅** (all 30 sprites in `frontend/public/sprites/` + wired into `sprites.ts`; preview in `./mockups/mushroom_30_variants_preview.png`).
   - ~~**2 decaying mossy tree stump tiles**~~ — **DONE ✅** (`tile_8.png`, `tile_9.png` in Day & Night, wired into `forestTiles.ts` as rare woodland landmarks).
   - ~~**Taller 2.5D Pacific Northwest evergreen forest backdrop + glowing mossy topsoil turf**~~ — **DONE ✅** (`frontend/public/backdrops/day.png` & `night.png`, `turf_day.png` & `turf_night.png`, wired into `AntFarmView.tsx`).
   - ~~**Stepped 32-bit geological soil cutaway strata + 16-bit subterranean inclusions**~~ — **DONE ✅** (`drawSoilCutawayStrata` in `forestTiles.ts` + 12 crisp 16×16 16-bit stones, clay clods, gravel, twigs, and a buried bone in `frontend/public/tiles/soil/props_{day,night}/prop_0..11.png`).
3. **Remaining Frontend Implementation (`frontend/src/`) — DONE ✅**
   - All assets wired, tested, and built cleanly with 0 TypeScript/Vite errors.

4. **Future Polish:**
   - ~~**Dynamic 2.5D Background Lighting Effects**~~ — **DONE ✅** (Live drifting/breathing diagonal golden streaming sunbeams + sunlit dust motes in Day Mode, and slow drifting moonlit valley mist + gentle bioluminescent mushroom breathing in Night Mode inside `AntFarmView.tsx`).
