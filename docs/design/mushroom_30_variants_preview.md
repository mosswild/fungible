# All 10 Species × 3 Distinct 32-Bit Growth Variants (30 Sprites)

All 20 new sprites (`_v1.png` and `_v2.png`) have been sliced, processed through the curved RGBA anatomical mask pipeline (`frontend/public/sprites/`), and wired directly into `sprites.ts` so both the **Top-Down Forest Floor** and **2.5D Ant-Farm** views automatically display organic multi-variant patches!

![All 10 Species × 3 Growth Variants](/Users/cfaber/repos/substrate/docs/design/mushroom_30_variants_preview.png)


## Some more problems

1. Brackets 1 and 3 have transparent space between the lobes making it look like they are floating.
2. Puffball #1 has a different shading compared to #2 and #3. I like the shading on 2 and 3 best so let's make it match.