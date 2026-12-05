import React, { useState } from "react";
import { Lock, Unlock, X } from "lucide-react";
import type {
  MorphologyId,
  PalettesResponse,
  PatternId,
  SpeciesConfig,
} from "../types/substrate";

interface SpeciesCustomizerProps {
  species: SpeciesConfig;
  catalog: PalettesResponse;
  onChange: (
    updates: Partial<Pick<SpeciesConfig, "morphology" | "palette_id" | "pattern" | "is_pinned">>
  ) => Promise<void>;
  onClose: () => void;
}

export const SpeciesCustomizer: React.FC<SpeciesCustomizerProps> = ({
  species,
  catalog,
  onChange,
  onClose,
}) => {
  const [saving, setSaving] = useState(false);

  const apply = async (
    updates: Partial<Pick<SpeciesConfig, "morphology" | "palette_id" | "pattern" | "is_pinned">>
  ) => {
    setSaving(true);
    try {
      await onChange(updates);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="customizer-popover" role="region" aria-label="Customize Species">
      <div className="customizer-header">
        <div>
          <h3>{species.ticker} Species</h3>
          <p className="muted-xs">Changes persist to SQLite</p>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label="Close species customizer"
          onClick={onClose}
        >
          <X size={16} />
        </button>
      </div>

      <div className="customizer-section">
        <label className="field-label" htmlFor="morph-select">
          Morphology
        </label>
        <select
          id="morph-select"
          className="select-input"
          value={species.morphology}
          disabled={saving}
          onChange={(e) => apply({ morphology: e.target.value as MorphologyId, is_pinned: true })}
        >
          {catalog.morphologies.map((m) => (
            <option key={m.id} value={m.id}>
              {m.name} — {m.archetype}
            </option>
          ))}
        </select>
      </div>

      <div className="customizer-section">
        <span className="field-label">Botanical Palette</span>
        <div className="palette-grid">
          {catalog.palettes.map((pal) => {
            const active = pal.id === species.palette_id;
            return (
              <button
                key={pal.id}
                type="button"
                className={`palette-swatch ${active ? "palette-swatch--active" : ""}`}
                title={pal.name}
                disabled={saving}
                onClick={() => apply({ palette_id: pal.id, is_pinned: true })}
              >
                <span
                  className="swatch-chip"
                  style={{
                    background: `linear-gradient(135deg, ${pal.primary}, ${pal.secondary}, ${pal.accent})`,
                  }}
                />
                <span className="swatch-label">{pal.name.split(" ")[0]}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="customizer-footer">
        <button
          type="button"
          className={`btn-pin ${species.is_pinned ? "btn-pin--locked" : ""}`}
          disabled={saving}
          onClick={() => apply({ is_pinned: !species.is_pinned })}
        >
          {species.is_pinned ? <Lock size={14} /> : <Unlock size={14} />}
          <span>{species.is_pinned ? "Pinned (Locked)" : "Pin Custom Style"}</span>
        </button>
      </div>
    </div>
  );
};
