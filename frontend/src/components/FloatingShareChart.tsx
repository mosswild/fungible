import React, { useMemo, useRef, useState } from "react";
import { ChevronDown, ChevronUp } from "lucide-react";

export type TimeframeRange = "1M" | "3M" | "6M" | "YTD" | "1Y" | "ALL";

export const TIMEFRAME_OPTIONS: TimeframeRange[] = ["1M", "3M", "6M", "YTD", "1Y", "ALL"];

interface FloatingShareChartProps {
  dates: string[];
  currentIndex: number;
  onChangeIndex: (idx: number) => void;
  focusedTicker: string | null;
  focusedYear?: string | null;
  isYtd?: boolean;
  timeframe?: TimeframeRange;
  onSelectTimeframe?: (tf: TimeframeRange) => void;
  activeShares: number;
  seriesValues: number[];
  accentColor: string;
  variant?: "floating" | "docked";
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export const FloatingShareChart: React.FC<FloatingShareChartProps> = ({
  dates,
  currentIndex,
  onChangeIndex,
  focusedTicker,
  focusedYear = null,
  isYtd = false,
  timeframe = "ALL",
  onSelectTimeframe,
  activeShares,
  seriesValues,
  accentColor,
  variant = "floating",
}) => {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [dragging, setDragging] = useState(false);
  const [collapsed, setCollapsed] = useState(false);

  const maxIdx = Math.max(0, dates.length - 1);
  const currentDate = dates[Math.max(0, Math.min(maxIdx, Math.round(currentIndex)))] ?? "—";

  const chart = useMemo(() => {
    const w = variant === "docked" ? 440 : 420;
    const h = variant === "docked" ? 320 : 140;
    const padL = 48;
    const padR = 14;
    const padT = 16;
    const padB = 26;
    const plotW = w - padL - padR;
    const plotH = h - padT - padB;

    if (seriesValues.length < 2) {
      return {
        w,
        h,
        padL,
        padR,
        padT,
        padB,
        plotW,
        plotH,
        linePath: "",
        activeLinePath: "",
        areaPath: "",
        cursorX: padL,
        cursorY: padT + plotH / 2,
        yTicks: [] as { y: number; label: string }[],
        xTicks: [] as { x: number; label: string }[],
      };
    }

    const rawMax = Math.max(1e-4, ...seriesValues);
    const rawMin = Math.min(...seriesValues);
    const isShortRange = !focusedYear && timeframe !== "ALL";
    let minVal = 0;
    let maxVal = rawMax * 1.08;
    if (isShortRange && rawMin > 0) {
      const range = Math.max(rawMax * 0.04, rawMax - rawMin);
      minVal = Math.max(0, rawMin - range * 0.25);
      maxVal = rawMax + range * 0.18;
    }
    const span = Math.max(1e-4, maxVal - minVal);

    const pts = seriesValues.map((v, i) => {
      const x = padL + (i / (seriesValues.length - 1)) * plotW;
      const y = padT + plotH - ((v - minVal) / span) * plotH;
      return { x, y };
    });

    const linePath = pts
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");

    const safeIdx = Math.max(0, Math.min(currentIndex, pts.length - 1));
    const lo = Math.floor(safeIdx);
    const hi = Math.min(pts.length - 1, Math.ceil(safeIdx));
    const frac = safeIdx - lo;
    const cPt =
      lo === hi
        ? pts[lo] ?? pts[0]
        : {
            x: pts[lo].x + (pts[hi].x - pts[lo].x) * frac,
            y: pts[lo].y + (pts[hi].y - pts[lo].y) * frac,
          };

    const activePts = pts.slice(0, lo + 1);
    if (frac > 1e-4) activePts.push(cPt);
    const activeLinePath = activePts
      .map((p, i) => `${i === 0 ? "M" : "L"}${p.x.toFixed(1)},${p.y.toFixed(1)}`)
      .join(" ");

    const lastActive = activePts[activePts.length - 1] ?? pts[0];
    const first = pts[0];
    const baselineY = padT + plotH;
    const areaPath = `${activeLinePath} L${lastActive.x.toFixed(1)},${baselineY.toFixed(1)} L${first.x.toFixed(1)},${baselineY.toFixed(1)} Z`;

    const yTicks = [0, 0.33, 0.66, 1].map((frac) => {
      const val = minVal + frac * span;
      return {
        y: padT + plotH - frac * plotH,
        label:
          val >= 1000
            ? `${(val / 1000).toFixed(span < 500 ? 2 : 1)}k`
            : span < 20
              ? val.toFixed(1)
              : Math.round(val).toString(),
      };
    });

    // Clean X-axis ticks adapted to timeframe:
    // - 1M: Month + Day (e.g. Nov 1, Nov 15, Nov 27)
    // - 3M / 6M / YTD / 1Y / Single-Year: Months (Jan, Mar, May...)
    // - ALL: Years (2019, 2021, 2023...)
    let xTicks: { x: number; label: string }[] = [];
    if (!focusedYear && timeframe === "1M") {
      const count = Math.min(4, dates.length);
      for (let k = 0; k < count; k++) {
        const idx = count === 1 ? 0 : Math.round((k / (count - 1)) * (dates.length - 1));
        const d = dates[idx];
        const m = Number(d.slice(5, 7)) - 1;
        const day = Number(d.slice(8, 10));
        xTicks.push({
          x: padL + (idx / Math.max(1, dates.length - 1)) * plotW,
          label: `${MONTH_NAMES[m] ?? ""} ${day}`,
        });
      }
    } else if (focusedYear || timeframe !== "ALL") {
      const rawMonthTicks: { x: number; label: string }[] = [];
      let lastYm = "";
      dates.forEach((d, idx) => {
        const ym = d.slice(0, 7);
        const m = Number(d.slice(5, 7)) - 1;
        if (ym !== lastYm && m >= 0 && m < 12) {
          lastYm = ym;
          rawMonthTicks.push({
            x: padL + (idx / Math.max(1, dates.length - 1)) * plotW,
            label: MONTH_NAMES[m],
          });
        }
      });
      const step = rawMonthTicks.length > 6 ? 2 : 1;
      xTicks = rawMonthTicks.filter((_, idx) => idx % step === 0);
    } else {
      const rawYearTicks: { x: number; label: string }[] = [];
      let lastYear = "";
      dates.forEach((d, idx) => {
        const yr = d.slice(0, 4);
        if (yr !== lastYear) {
          lastYear = yr;
          rawYearTicks.push({
            x: padL + (idx / Math.max(1, dates.length - 1)) * plotW,
            label: yr,
          });
        }
      });
      const step = rawYearTicks.length > 6 ? 2 : 1;
      xTicks = rawYearTicks.filter((_, idx) => idx % step === 0 || idx === rawYearTicks.length - 1);
    }

    return {
      w,
      h,
      padL,
      padR,
      padT,
      padB,
      plotW,
      plotH,
      linePath,
      activeLinePath,
      areaPath,
      cursorX: cPt.x,
      cursorY: cPt.y,
      yTicks,
      xTicks,
    };
  }, [seriesValues, dates, currentIndex, focusedYear, timeframe, variant]);

  const growthStats = useMemo(() => {
    if (seriesValues.length < 2) return null;
    const start = seriesValues[0];
    const clamped = Math.max(0, Math.min(currentIndex, seriesValues.length - 1));
    const lo = Math.floor(clamped);
    const hi = Math.min(seriesValues.length - 1, Math.ceil(clamped));
    const frac = clamped - lo;
    const curr = seriesValues[lo] + (seriesValues[hi] - seriesValues[lo]) * frac;
    const delta = curr - start;
    const pct = start > 0 ? (delta / start) * 100 : null;
    return { delta, pct };
  }, [seriesValues, currentIndex]);

  const scrubFromClientX = (clientX: number) => {
    const svg = svgRef.current;
    if (!svg || dates.length < 2) return;
    const rect = svg.getBoundingClientRect();
    const relX = ((clientX - rect.left) / rect.width) * chart.w;
    const ratio = Math.max(0, Math.min(1, (relX - chart.padL) / chart.plotW));
    onChangeIndex(ratio * maxIdx);
  };

  return (
    <aside
      className={
        variant === "docked"
          ? "docked-chart-panel"
          : `floating-chart-card ${collapsed ? "floating-chart-card--collapsed" : ""}`
      }
      style={{ ["--accent-color" as string]: accentColor }}
      aria-label="Share accumulation chart"
    >
      <div className="floating-chart-header">
        <div className="floating-chart-title">
          <span className="floating-chart-dot" style={{ backgroundColor: accentColor }} />
          <span className="floating-chart-label">
            {focusedTicker
              ? focusedYear
                ? `${focusedTicker} · ${focusedYear}${isYtd ? " YTD" : ""}`
                : `${focusedTicker} Shares`
              : "Portfolio Shares"}
          </span>
          <span className="floating-chart-value">
            {activeShares.toLocaleString(undefined, { maximumFractionDigits: 2 })}
          </span>
        </div>

        <div className="floating-chart-right">
          {growthStats !== null && (
            <div className="floating-chart-badges">
              <span className="floating-chart-growth">
                {growthStats.delta >= 0 ? "+" : ""}
                {growthStats.delta.toLocaleString(undefined, { maximumFractionDigits: 2 })} sh
              </span>
              {growthStats.pct !== null && (
                <span className="floating-chart-growth floating-chart-growth--pct">
                  {growthStats.pct >= 0 ? "+" : ""}
                  {growthStats.pct.toFixed(0)}%
                </span>
              )}
            </div>
          )}
          {variant === "floating" && (
            <button
              type="button"
              className="icon-btn"
              aria-label={collapsed ? "Expand share chart" : "Minimize share chart"}
              onClick={() => setCollapsed((c) => !c)}
            >
              {collapsed ? <ChevronUp size={15} /> : <ChevronDown size={15} />}
            </button>
          )}
        </div>
      </div>

      {(variant === "docked" || !collapsed) && (
        <>
          {onSelectTimeframe && (
            <div className="chart-timeframe-bar" role="group" aria-label="Timeframe range">
              {TIMEFRAME_OPTIONS.map((tf) => {
                const isActive = !focusedYear && timeframe === tf;
                return (
                  <button
                    key={tf}
                    type="button"
                    className={`chart-tf-btn ${isActive ? "chart-tf-btn--active" : ""}`}
                    onClick={() => onSelectTimeframe(tf)}
                  >
                    {tf}
                  </button>
                );
              })}
            </div>
          )}
          <div
            className={variant === "docked" ? "docked-chart-body" : "floating-chart-body"}
            title={`Click or drag to scrub (${currentDate})`}
          >
          <svg
            ref={svgRef}
            viewBox={`0 0 ${chart.w} ${chart.h}`}
            className="precision-chart-svg"
            role="slider"
            aria-label="Synchronized share accumulation chart"
            aria-valuemin={0}
            aria-valuemax={maxIdx}
            aria-valuenow={currentIndex}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              setDragging(true);
              scrubFromClientX(e.clientX);
            }}
            onPointerMove={(e) => {
              if (dragging) scrubFromClientX(e.clientX);
            }}
            onPointerUp={() => setDragging(false)}
            onPointerCancel={() => setDragging(false)}
          >
            <defs>
              <linearGradient id="floatingAreaFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={accentColor} stopOpacity="0.42" />
                <stop offset="100%" stopColor={accentColor} stopOpacity="0.03" />
              </linearGradient>
            </defs>

            {chart.yTicks.map((tick, idx) => (
              <g key={idx}>
                <line
                  x1={chart.padL}
                  y1={tick.y}
                  x2={chart.w - chart.padR}
                  y2={tick.y}
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1"
                />
                <text
                  x={chart.padL - 8}
                  y={tick.y + 3.5}
                  textAnchor="end"
                  fill="rgba(176, 190, 210, 0.8)"
                  fontSize="10.5"
                  fontFamily="JetBrains Mono, ui-monospace, monospace"
                >
                  {tick.label}
                </text>
              </g>
            ))}

            {chart.xTicks.map((tick) => (
              <text
                key={tick.label}
                x={tick.x}
                y={chart.h - 5}
                textAnchor="middle"
                fill="rgba(176, 190, 210, 0.72)"
                fontSize="10.5"
                fontFamily="JetBrains Mono, ui-monospace, monospace"
              >
                {tick.label}
              </text>
            ))}

            {chart.linePath && (
              <path
                d={chart.linePath}
                fill="none"
                stroke="rgba(255,255,255,0.18)"
                strokeWidth="1.4"
                strokeDasharray="3 3"
              />
            )}

            {chart.areaPath && <path d={chart.areaPath} fill="url(#floatingAreaFill)" />}
            {chart.activeLinePath && (
              <>
                <path
                  d={chart.activeLinePath}
                  fill="none"
                  stroke={accentColor}
                  strokeOpacity="0.3"
                  strokeWidth="6"
                  strokeLinejoin="round"
                />
                <path
                  d={chart.activeLinePath}
                  fill="none"
                  stroke={accentColor}
                  strokeWidth="2.4"
                  strokeLinejoin="round"
                />
              </>
            )}

            <line
              x1={chart.cursorX}
              y1={chart.padT}
              x2={chart.cursorX}
              y2={chart.padT + chart.plotH}
              stroke="rgba(255,255,255,0.65)"
              strokeDasharray="3 3"
              strokeWidth="1.2"
            />
            <circle
              cx={chart.cursorX}
              cy={chart.cursorY}
              r={4.5}
              fill="#ffffff"
              stroke={accentColor}
              strokeWidth="2.4"
            />
          </svg>
        </div>
        </>
      )}
    </aside>
  );
};
