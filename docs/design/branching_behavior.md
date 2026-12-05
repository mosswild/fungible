# Branching Behavior

## Original Notes & Problem Statement

> First the taproot is still linearly related to time and grows down at a constant rate. Based on the first purchase in a time segment (i.e. a year or a quarter) the first branching point will appear at the appropriate length on the tap root. For example, if the first purchase happened in Q4 of that year the first branch should appear near the end of the taproot for that year. The branch should grow downwards.
>
> At no point should a branch intersect another branch.
>
> Branch length and width should be proportional to the number of shares purchased.
>
> The movement and shape of the branch should appear organic like a tree root.

### Why the Previous Downward-Chain Implementation Struggled
1. **Aspect-ratio compression in All-Years view:** Each year band is ~`60px` tall × ~`800px` wide (12:1). Cramming 26 biweekly purchases vertically into `60px` leaves ~`2px` per purchase, compressing branches into a single crowded rope.
2. **The non-crossing barrier distortion:** When every new branch must stay strictly to the right of the previous branch (`x >= prevBranch(y) + gap`), a **small purchase** that follows a **large purchase** gets forced all the way out past the large branch — making small buys appear as long as (or longer than!) large buys.

---

## Proposed Alternative Branching Behaviors

### Model 1 — Main Lateral Runner + Alternating Up/Down Offshoots ("Botanical Spine")
Each year/segment grows **one organic lateral main root** rightward from the taproot (moving left → right from Jan → Dec with gentle natural undulation). Each individual purchase forks off that spine, alternating **above and below** into open soil.

```text
2019 │        ╭──• (big buy)          ╭─• (med)
     ├──•──•──┴────•────•────•────•───┴────•────•──
     │     ╰• (tiny)    ╰───• (big)        ╰• (tiny)
```

- **Time mapping:** Vertical taproot = Years; horizontal position along each year's lateral root = date within the year (Jan → Dec).
- **Length & width honesty:** **100% exact.** Every purchase grows into its own unobstructed upper or lower pocket — small buys are genuinely tiny twigs, large buys are genuinely long, thick roots.
- **Zero crossings:** Naturally collision-free because alternating offshoots grow away from the spine into separate spaces.
- **Visual feel:** Very legible, easy to hover/click any individual buy, looks like an organic creeping rhizome/root runner.

---

### Model 2 — True Multi-Scale Botanical Hierarchy ("Taproot → Year → Quarter → Purchase")
Uses natural biological hierarchy matched to the zoom level so nothing ever gets crushed:
- **In All-Years view:** Each year sprouts **1 bold primary root** off the taproot that forks into **up to 4 spacious Quarterly limbs (Q1–Q4)** (length & width strictly proportional to quarterly shares bought). With only 4 limbs per `60px` year band, every limb has huge breathing room and organic tree-root curves.
- **In Single-Year view (zoomed in, ~500px tall):** Each Quarter limb unfolds into its **individual biweekly purchase twigs** branching off both sides of the Quarter limb!

```text
All Years (60px/yr):
2019 ├───╮  (Q1)
     │   ├───╮  (Q2)
     │   │   ╰───────╮ (Q3 - large!)
     │   ╰──╮ (Q4)

Single Year (500px tall — zoomed into 2019):
Q1   ├──╮──• (Jan 4)
     │  ╰────• (Jan 18)
     │     ╰• (Feb 1)
```

- **Time mapping:** Vertical axis remains chronological (`Years` in All-Years, `Quarters/Months` in Single-Year).
- **Length & width honesty:** **High.** Quarterly limbs have wide open soil in All-Years; individual twigs fork into wide open space in Single-Year.
- **Zero crossings:** Easy to guarantee cleanly because density stays low at every zoom level.
- **Visual feel:** Closest to a real branching tree/mycelium hierarchy; rewards clicking into a year to reveal fine detail.

---

### Model 3 — Direct Taproot Lateral Roots ("Horizontal Strata Ribbons")
Every purchase attaches **directly to the taproot** at its exact `y = dateToY(date)` and grows **horizontally rightward** with gentle organic root wave, where **horizontal length `L` and width `W` are strictly proportional to shares purchased**. (In All-Years view, optionally aggregates by Month or Quarter so horizontal lanes stay spacious; unfolds to every buy when zoomed into a single year.)

```text
2019 ├───•~~~~~~~~~~~~~~          (large buy: long & thick)
     ├─•~~~                       (tiny buy: short & fine)
     ├────•~~~~~~~~~~~~~~~~~~~~~  (huge buy: reaches far right)
     ├─•~~~~                      (small buy)
```

- **Time mapping:** **100% strict `Y = exact date`** on every single node.
- **Length & width honesty:** **100% exact** — you can literally read share purchase sizes at a glance like an organic botanical bar chart!
- **Zero crossings:** **100% guaranteed** because each root waves gently inside its own horizontal lane.
- **Visual feel:** Super clean, readable, and data-faithful; feels more like organic subterranean root-strata / lichen fibers than a nested branching tree.

## Comparison Summary

| Model | Honest Share Length? | Strict `Y = Date`? | Organic Tree-Root Look | All-Years Clarity |
| :--- | :---: | :---: | :---: | :---: |
| **1. Lateral Runner + Up/Down Offshoots** | **Exact** | Years on Y, Date on X | High (rhizome/fern) | High |
| **2. Multi-Scale Hierarchy (Yr → Qtr → Buy)** | **High** | Very High | **Highest (true tree)** | **Highest** |
| **3. Direct Taproot Lateral Roots** | **Exact** | **Exact** | Medium (root strata) | High (w/ Qtr/Mo agg) |

### Companion UX Enhancement (Works with Any Model)
- **Hover Spotlight Dimming:** When hovering any purchase branch or node, softly dim all other branches to ~`25%` opacity so the hovered root, its exact length, and its node leap cleanly into focus.
