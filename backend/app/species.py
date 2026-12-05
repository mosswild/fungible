from __future__ import annotations

import hashlib
from typing import Any

MORPHOLOGIES = [
    {
        "id": "AGARIC",
        "name": "Agaric",
        "description": "Classic domed mushroom with underside gills and stem ring.",
        "archetype": "Amanita muscaria",
    },
    {
        "id": "CHANTERELLE",
        "name": "Chanterelle",
        "description": "Wavy funnel-shaped cap with flowing decurrent ridges.",
        "archetype": "Cantharellus cibarius",
    },
    {
        "id": "BRACKET",
        "name": "Bracket",
        "description": "Layered, overlapping fan-shaped turkey-tail shelves.",
        "archetype": "Trametes versicolor",
    },
    {
        "id": "CORAL",
        "name": "Coral",
        "description": "Upright, multi-forked antler-like branching tips.",
        "archetype": "Clavaria zollingeri",
    },
    {
        "id": "MOREL",
        "name": "Morel",
        "description": "Elongated conical cap with honeycomb pits and ridges.",
        "archetype": "Morchella esculenta",
    },
    {
        "id": "PUFFBALL",
        "name": "Puffball",
        "description": "Pear-shaped sessile fruiting body with subtle apical pore.",
        "archetype": "Lycoperdon perlatum",
    },
    {
        "id": "BOLETE",
        "name": "Bolete",
        "description": "Plump porcini cushion cap atop a stout bulbous stem.",
        "archetype": "Boletus edulis",
    },
    {
        "id": "INKCAP",
        "name": "Inkcap",
        "description": "Tall, narrow shaggy-mane bell cap with layered scales.",
        "archetype": "Coprinus comatus",
    },
    {
        "id": "OYSTER",
        "name": "Oyster",
        "description": "Asymmetric fanned cluster of smooth shell-shaped caps.",
        "archetype": "Pleurotus ostreatus",
    },
    {
        "id": "PARASOL",
        "name": "Parasol",
        "description": "Wide umbonate umbrella cap balanced on a tall slender stem.",
        "archetype": "Macrolepiota procera",
    },
]

PATTERNS = [
    {"id": "SOLID", "name": "Solid", "description": "Clean, monochromatic color field."},
    {"id": "SPECKLED", "name": "Speckled", "description": "Irregular, high-contrast surface spots."},
    {"id": "RINGS", "name": "Rings", "description": "Concentric growth rings from cap apex."},
    {"id": "STRIATIONS", "name": "Striations", "description": "Vertical fine-line grooves on cap."},
    {"id": "BIOLUMINESCENT", "name": "Bioluminescent", "description": "Dark core with vibrant glowing margins."},
    {"id": "GRADIENT", "name": "Gradient", "description": "Smooth vertical or radial color transition."},
]

PALETTES: list[dict[str, str]] = [
    {
        "id": "verdant-canopy",
        "name": "Verdant Canopy",
        "primary": "#26a862",
        "secondary": "#f2c14e",
        "accent": "#d4ff9e",
        "ground": "#12261b",
        "glow": "#5ce085",
    },
    {
        "id": "bioluminescent-abyss",
        "name": "Bioluminescent Abyss",
        "primary": "#1da6d9",
        "secondary": "#c26bff",
        "accent": "#8af5ff",
        "ground": "#0f202b",
        "glow": "#38e8ff",
    },
    {
        "id": "autumnal-decay",
        "name": "Autumnal Decay",
        "primary": "#8c3d22",
        "secondary": "#ff9d2e",
        "accent": "#ffd37a",
        "ground": "#241610",
        "glow": "#f08c42",
    },
    {
        "id": "mycelial-albino",
        "name": "Mycelial Albino",
        "primary": "#f2b3c2",
        "secondary": "#d91e43",
        "accent": "#ffe0e8",
        "ground": "#221b1e",
        "glow": "#ff8fa8",
    },
    {
        "id": "amethyst-forest",
        "name": "Amethyst Forest",
        "primary": "#8c4ce8",
        "secondary": "#38e3be",
        "accent": "#e0c4ff",
        "ground": "#1d1429",
        "glow": "#b07aff",
    },
    {
        "id": "solar-spore",
        "name": "Solar Spore",
        "primary": "#e87a1e",
        "secondary": "#f53b57",
        "accent": "#ffe07d",
        "ground": "#281b10",
        "glow": "#ffaa3b",
    },
    {
        "id": "sanguine-cap",
        "name": "Sanguine Cap",
        "primary": "#e03568",
        "secondary": "#f5c242",
        "accent": "#ffb3cf",
        "ground": "#291318",
        "glow": "#ff5c8a",
    },
    {
        "id": "shadow-shroom",
        "name": "Shadow Shroom",
        "primary": "#92a7bf",
        "secondary": "#1d7a9c",
        "accent": "#c8e8f5",
        "ground": "#151a22",
        "glow": "#7cb8d9",
    },
    {
        "id": "lichen-frost",
        "name": "Lichen Frost",
        "primary": "#42c4a2",
        "secondary": "#d182ff",
        "accent": "#d9fff4",
        "ground": "#122420",
        "glow": "#69f0cb",
    },
    {
        "id": "terracotta-strata",
        "name": "Terracotta Strata",
        "primary": "#c75838",
        "secondary": "#5ec9b0",
        "accent": "#f5ceb8",
        "ground": "#241714",
        "glow": "#e37e5f",
    },
    {
        "id": "deep-sea-vent",
        "name": "Deep Sea Vent",
        "primary": "#6b544c",
        "secondary": "#ff6a1a",
        "accent": "#ffd099",
        "ground": "#1f1512",
        "glow": "#ff7c3d",
    },
    {
        "id": "spore-glow",
        "name": "Spore Glow",
        "primary": "#8ad633",
        "secondary": "#9b52ff",
        "accent": "#e4ffa8",
        "ground": "#192412",
        "glow": "#a8f244",
    },
]

MORPHOLOGY_IDS = [m["id"] for m in MORPHOLOGIES]
PATTERN_IDS = [p["id"] for p in PATTERNS]
PALETTE_IDS = [p["id"] for p in PALETTES]


def generate_species_defaults(ticker: str, display_name: str | None = None) -> dict[str, Any]:
    """Deterministically map a ticker symbol to fungal visual traits via SHA-256."""
    normalized = ticker.strip().upper()
    digest = hashlib.sha256(normalized.encode("utf-8")).digest()

    morphology = MORPHOLOGY_IDS[digest[0] % len(MORPHOLOGY_IDS)]
    palette_id = PALETTE_IDS[digest[1] % len(PALETTE_IDS)]
    pattern = PATTERN_IDS[digest[2] % len(PATTERN_IDS)]

    # Deterministic anchor coordinates bounded comfortably inside [0.14, 0.86]
    raw_x = int.from_bytes(digest[4:8], "big") / 0xFFFFFFFF
    raw_y = int.from_bytes(digest[8:12], "big") / 0xFFFFFFFF
    seed_x = round(0.14 + raw_x * 0.72, 6)
    seed_y = round(0.14 + raw_y * 0.72, 6)

    return {
        "ticker": normalized,
        "display_name": display_name or normalized,
        "morphology": morphology,
        "palette_id": palette_id,
        "pattern": pattern,
        "seed_x": seed_x,
        "seed_y": seed_y,
        "is_pinned": False,
    }
