import { useEffect, useState } from "react";
import { formatTime } from "../lib/format";

/**
 * Blocking progress card. The elapsed clock runs in the panel itself, so it
 * keeps ticking even when Premiere is busy and progress events lag behind;
 * the bar animates until the first real progress arrives.
 */
export const AnalysisOverlay = ({
  title = "Analyzing audio",
  pct,
  message,
  note,
  onCancel,
}: {
  title?: string;
  pct: number;
  message: string;
  /** Extra guidance under the progress, e.g. "do not touch the timeline". */
  note?: string;
  onCancel?: () => void;
}) => {
  const [startedAt] = useState(() => Date.now());
  const [elapsedSec, setElapsedSec] = useState(0);

  useEffect(() => {
    const timer = window.setInterval(
      () => setElapsedSec((Date.now() - startedAt) / 1000),
      500
    );
    return () => window.clearInterval(timer);
  }, [startedAt]);

  const indeterminate = pct <= 0;

  return (
    <div className="overlay" role="alertdialog" aria-label={title}>
      <div className="overlay-card">
        <div className="overlay-head">
          <span className="spinner" aria-hidden="true" />
          <h2>{title}</h2>
          <span className="overlay-elapsed">{formatTime(elapsedSec)}</span>
        </div>
        <div className={indeterminate ? "progress-track is-indeterminate" : "progress-track"}>
          <span
            className="progress-fill"
            style={indeterminate ? undefined : { width: `${Math.max(2, Math.min(100, pct))}%` }}
          />
        </div>
        <div className="overlay-status">
          <p className="overlay-message">{message || "Starting…"}</p>
          {!indeterminate && <p className="overlay-pct">{Math.round(pct)}%</p>}
        </div>
        {note && <p className="overlay-note">{note}</p>}
        {onCancel && (
          <button className="secondary secondary-wide" type="button" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
};
