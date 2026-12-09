import { useCallback, useRef } from "react";
import type { CutRange, TimeRange } from "../../../shared/types";
import { clamp, formatDuration, formatTime } from "../lib/format";
import { BracketIcon } from "./icons";

/**
 * Full-timeline overview with a draggable cut range (§3.2). Restricts which
 * part of the already-analyzed audio gets cut, independent of page 1's scope.
 * Its handles are brackets, not "I"/"O", so they are never mistaken for
 * Premiere's own In/Out points. Pressing on the track moves the playhead.
 */
export const RangeScrubber = ({
  durationSec,
  startSec,
  endSec,
  onChange,
  cuts = [],
  viewport,
  playheadSec,
  onPlayheadChange,
  compact,
}: {
  durationSec: number;
  startSec: number;
  endSec: number;
  onChange: (startSec: number, endSec: number) => void;
  cuts?: CutRange[];
  viewport?: TimeRange;
  playheadSec?: number;
  onPlayheadChange?: (sec: number) => void;
  compact?: boolean;
}) => {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const span = Math.max(durationSec, 0.001);
  const percent = (sec: number) => `${(sec / span) * 100}%`;

  const secondsAt = useCallback(
    (clientX: number) => {
      const rect = trackRef.current?.getBoundingClientRect();
      if (!rect || rect.width === 0) return 0;
      return clamp(
        ((clientX - rect.left) / rect.width) * durationSec,
        0,
        durationSec
      );
    },
    [durationSec]
  );

  const dragHandle = (handle: "start" | "end") => ({
    onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
      event.stopPropagation();
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
      if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
      const sec = secondsAt(event.clientX);
      if (handle === "start") {
        onChange(Math.min(sec, endSec - 0.25), endSec);
      } else {
        onChange(startSec, Math.max(sec, startSec + 0.25));
      }
    },
  });

  const dragPlayhead = onPlayheadChange
    ? {
        onPointerDown: (event: React.PointerEvent<HTMLDivElement>) => {
          event.stopPropagation();
          event.currentTarget.setPointerCapture(event.pointerId);
          onPlayheadChange(secondsAt(event.clientX));
        },
        onPointerMove: (event: React.PointerEvent<HTMLDivElement>) => {
          if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
          onPlayheadChange(secondsAt(event.clientX));
        },
      }
    : undefined;

  return (
    <div className={compact ? "scrubber is-compact" : "scrubber"}>
      <div
        className="scrubber-track"
        ref={trackRef}
        title="Click or drag to move the playhead"
        {...dragPlayhead}
      >
        {cuts.map((cut, index) => (
          <span
            key={index}
            className="scrubber-cut"
            style={{
              left: percent(cut.startSec),
              width: `max(1px, ${((cut.endSec - cut.startSec) / span) * 100}%)`,
            }}
          />
        ))}

        <span
          className="scrubber-selection"
          style={{
            left: percent(startSec),
            width: percent(endSec - startSec),
          }}
        />

        {viewport && (
          <span
            className="scrubber-viewport"
            style={{
              left: percent(viewport.startSec),
              width: percent(viewport.endSec - viewport.startSec),
            }}
          />
        )}

        {playheadSec !== undefined && (
          <div
            className="scrubber-playhead"
            style={{ left: percent(playheadSec) }}
            title="Playhead — drag to scrub"
            {...dragPlayhead}
          >
            <span className="scrubber-playhead-head" />
          </div>
        )}

        <div
          className="scrubber-handle scrubber-handle-in"
          style={{ left: percent(startSec) }}
          title="Cut range start — drag, or press I at the playhead"
          {...dragHandle("start")}
        >
          <BracketIcon side="start" size={12} />
        </div>
        <div
          className="scrubber-handle scrubber-handle-out"
          style={{ left: percent(endSec) }}
          title="Cut range end — drag, or press O at the playhead"
          {...dragHandle("end")}
        >
          <BracketIcon side="end" size={12} />
        </div>
      </div>

      <div className="scrubber-readout">
        <span>{formatTime(startSec)}</span>
        <span className="scrubber-readout-label">
          Cut range · {formatDuration(Math.max(0, endSec - startSec))}
        </span>
        <span>{formatTime(endSec)}</span>
      </div>
    </div>
  );
};
