import type { CutRange, TimeRange } from "../../../shared/types";

/**
 * Page 1's strip: what is analyzed, what is ignored, and — once a run has
 * happened — which sections were touched by a process (§3.1).
 */
export const MiniTimeline = ({
  durationSec,
  analyzed,
  ignored,
  processed,
}: {
  durationSec: number;
  analyzed: TimeRange[];
  ignored: TimeRange[];
  processed: CutRange[];
}) => {
  const span = Math.max(durationSec, 0.001);
  const style = (range: TimeRange) => ({
    left: `${(range.startSec / span) * 100}%`,
    width: `max(2px, ${((range.endSec - range.startSec) / span) * 100}%)`,
  });

  return (
    <div className="mini-timeline">
      <div className="mini-timeline-track">
        {ignored.map((range, index) => (
          <span key={`i${index}`} className="mt-ignored" style={style(range)} />
        ))}
        {analyzed.map((range, index) => (
          <span key={`a${index}`} className="mt-analyzed" style={style(range)} />
        ))}
        <div className="mini-timeline-markers">
          {processed.map((range, index) => (
            <span key={`p${index}`} className="mt-processed" style={style(range)} />
          ))}
        </div>
      </div>

      <ul className="legend">
        <li>
          <i className="swatch swatch-analyzed" />
          Analyzed sections
        </li>
        <li>
          <i className="swatch swatch-ignored" />
          Ignored sections
        </li>
        <li>
          <i className="swatch swatch-processed" />
          Affected by processes
        </li>
      </ul>
    </div>
  );
};
