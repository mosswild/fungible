import React, { useMemo, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";
import type { Palette, SpeciesConfig } from "../types/substrate";

interface FloatingHoldingsPanelProps {
  holdings: Record<string, number>;
  speciesMap: Record<string, SpeciesConfig>;
  palettesById: Record<string, Palette>;
  defaultPalette: Palette;
  onSelectTicker: (ticker: string) => void;
}

export const FloatingHoldingsPanel: React.FC<FloatingHoldingsPanelProps> = ({
  holdings,
  speciesMap,
  palettesById,
  defaultPalette,
  onSelectTicker,
}) => {
  const [collapsed, setCollapsed] = useState(false);

  const items = useMemo(() => {
    const active = Object.entries(holdings)
      .filter(([ticker, shares]) => shares > 0.0001 && Boolean(speciesMap[ticker]))
      .map(([ticker, shares]) => {
        const sp = speciesMap[ticker];
        const refPrice = sp.reference_price && sp.reference_price > 0 ? sp.reference_price : 1;
        return {
          ticker,
          species: sp,
          shares,
          weight: shares * refPrice,
          palette: palettesById[sp.palette_id] ?? defaultPalette,
        };
      });

    const totalWeight = active.reduce((sum, it) => sum + it.weight, 0);
    return active
      .map((it) => ({
        ...it,
        pct: totalWeight > 0 ? (it.weight / totalWeight) * 100 : 0,
      }))
      .sort((a, b) => b.weight - a.weight);
  }, [holdings, speciesMap, palettesById, defaultPalette]);

  if (items.length === 0) return null;

  return (
    <aside
      className={`floating-holdings-card ${collapsed ? "floating-holdings-card--collapsed" : ""}`}
      aria-label="Portfolio holdings list"
    >
      <div className="floating-holdings-header">
        <div className="floating-holdings-title">
          <span className="floating-holdings-label">Holdings</span>
          <span className="floating-holdings-count">{items.length}</span>
        </div>
        <button
          type="button"
          className="icon-btn"
          aria-label={collapsed ? "Expand holdings list" : "Collapse holdings list"}
          onClick={() => setCollapsed((c) => !c)}
        >
          {collapsed ? <ChevronDown size={15} /> : <ChevronUp size={15} />}
        </button>
      </div>

      {!collapsed && (
        <div className="floating-holdings-list">
          {items.map((item) => (
            <button
              key={item.ticker}
              type="button"
              className="floating-holding-row"
              onClick={() => onSelectTicker(item.ticker)}
              title={`Inspect ${item.species.display_name} in 2.5D view`}
            >
              <span
                className="floating-holding-dot"
                style={{ backgroundColor: item.palette.glow }}
              />
              <span className="floating-holding-main">
                <span className="floating-holding-ticker">{item.ticker}</span>
                <span className="floating-holding-name">{item.species.display_name}</span>
              </span>
              <span className="floating-holding-metrics">
                <span className="floating-holding-shares">
                  {item.shares.toLocaleString(undefined, { maximumFractionDigits: 2 })} sh
                </span>
                <span className="floating-holding-pct">
                  {item.pct >= 1 ? `${Math.round(item.pct)}%` : "<1%"}
                </span>
              </span>
            </button>
          ))}
        </div>
      )}
    </aside>
  );
};
