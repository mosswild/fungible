import React from "react";
import { Pause, Play } from "lucide-react";

interface TimelineBarProps {
  dates: string[];
  currentIndex: number;
  isPlaying: boolean;
  playbackSpeed: 1 | 2;
  onToggleSpeed: () => void;
  onTogglePlay: () => void;
  onChangeIndex: (idx: number) => void;
  focusedTicker: string | null;
  activeShares: number;
  accentColor: string;
}

export const TimelineBar: React.FC<TimelineBarProps> = ({
  dates,
  currentIndex,
  isPlaying,
  playbackSpeed,
  onToggleSpeed,
  onTogglePlay,
  onChangeIndex,
  focusedTicker,
  activeShares,
  accentColor,
}) => {
  const maxIdx = Math.max(0, dates.length - 1);
  const currentDate = dates[Math.max(0, Math.min(maxIdx, Math.round(currentIndex)))] ?? "—";

  return (
    <footer
      className="timeline-dock"
      style={{ ["--accent-color" as string]: accentColor }}
    >
      <div className="timeline-scrubber-row">
        <button
          type="button"
          className="play-btn"
          aria-label={isPlaying ? "Pause timeline playback" : "Play timeline playback"}
          onClick={onTogglePlay}
          disabled={dates.length < 2}
        >
          {isPlaying ? <Pause size={15} /> : <Play size={15} />}
        </button>

        <button
          type="button"
          className="speed-btn"
          aria-label={`Playback speed ${playbackSpeed}x`}
          onClick={onToggleSpeed}
          title="Toggle playback speed"
        >
          {playbackSpeed}x
        </button>

        <span className="timeline-date-badge">{dates[0]?.slice(0, 7) ?? ""}</span>

        <input
          type="range"
          className="timeline-range"
          aria-label="Portfolio history timeline scrubber"
          min={0}
          max={maxIdx}
          step="any"
          value={Math.max(0, Math.min(currentIndex, maxIdx))}
          disabled={dates.length < 2}
          onChange={(e) => onChangeIndex(Number(e.target.value))}
        />

        <span className="timeline-date-badge timeline-date-badge--active">
          {currentDate}
        </span>

        <div className="timeline-pill-summary">
          <span className="center-ticker">
            {focusedTicker ? `${focusedTicker}:` : "Portfolio:"}
          </span>
          <span className="center-shares">
            {activeShares.toLocaleString(undefined, { maximumFractionDigits: 2 })} sh
          </span>
        </div>
      </div>
    </footer>
  );
};
