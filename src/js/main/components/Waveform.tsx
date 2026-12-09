import { useCallback, useEffect, useRef, useState } from "react";
import type { CutRange, SilenceRange } from "../../../shared/types";
import { type AudioProfile, dbToAmplitude } from "../lib/audioProfile";
import { clamp } from "../lib/format";

const COLORS = {
  background: "#14161c",
  grid: "#20242d",
  speech: "#cfd4de",
  quiet: "#586070",
  cutFill: "rgba(255, 95, 31, 0.16)",
  cutEdge: "#ff5f1f",
  marginFill: "rgba(62, 207, 142, 0.18)",
  marginEdge: "#3ecf8e",
  threshold: "#2ec4e6",
  thresholdFill: "rgba(46, 196, 230, 0.16)",
  playhead: "#ffffff",
};

const PLAYHEAD_HIT_PX = 10;
const THRESHOLD_HIT_PX = 6;
const THRESHOLD_MIN_DB = -60;
const THRESHOLD_MAX_DB = -5;

/** Vertical layout shared by drawing and hit-testing. */
const verticalLayout = (height: number) => {
  const mid = height / 2;
  return { mid, halfHeight: mid - 6 };
};

const inRanges = (ranges: { startSec: number; endSec: number }[], sec: number) =>
  ranges.some((range) => sec >= range.startSec && sec < range.endSec);

export const Waveform = ({
  profile,
  viewStartSec,
  viewDurationSec,
  thresholdDb,
  onThresholdChange,
  silences,
  cuts,
  playheadSec,
  onViewStartChange,
  onScrub,
}: {
  profile: AudioProfile;
  viewStartSec: number;
  viewDurationSec: number;
  thresholdDb: number;
  /** Dragging the dashed line edits the threshold when this is given. */
  onThresholdChange?: (db: number) => void;
  silences: SilenceRange[];
  cuts: CutRange[];
  playheadSec: number;
  onViewStartChange: (startSec: number) => void;
  onScrub: (sec: number) => void;
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const dragRef = useRef<
    | { mode: "pan"; x: number; viewStartSec: number }
    | { mode: "scrub" }
    | { mode: "threshold" }
    | null
  >(null);
  const [thresholdActive, setThresholdActive] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const observer = new ResizeObserver(() => {
      setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    });
    observer.observe(canvas);
    setSize({ width: canvas.clientWidth, height: canvas.clientHeight });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx || size.width === 0 || size.height === 0) return;

    const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(size.width * dpr);
    canvas.height = Math.floor(size.height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const { width, height } = size;
    const { mid, halfHeight } = verticalLayout(height);
    const secPerPixel = viewDurationSec / width;
    const secPerWindow = profile.windowMs / 1000;
    const timeToX = (sec: number) => (sec - viewStartSec) / secPerPixel;

    ctx.fillStyle = COLORS.background;
    ctx.fillRect(0, 0, width, height);

    // Detected silence, minus what the margins protect, is what gets cut. Draw
    // the surviving margin slivers green and the cut itself orange.
    const band = (fromSec: number, toSec: number, color: string) => {
      const x = timeToX(fromSec);
      const w = (toSec - fromSec) / secPerPixel;
      if (w <= 0 || x + w < 0 || x > width) return;
      ctx.fillStyle = color;
      ctx.fillRect(x, 0, w, height);
    };

    silences.forEach((silence) => {
      const overlapping = cuts.filter(
        (cut) => cut.endSec > silence.startSec && cut.startSec < silence.endSec
      );
      let cursor = silence.startSec;
      overlapping.forEach((cut) => {
        band(cursor, cut.startSec, COLORS.marginFill);
        cursor = Math.max(cursor, cut.endSec);
      });
      band(cursor, silence.endSec, COLORS.marginFill);
    });

    cuts.forEach((cut) => {
      band(cut.startSec, cut.endSec, COLORS.cutFill);
      const x = timeToX(cut.startSec);
      const w = (cut.endSec - cut.startSec) / secPerPixel;
      if (x + w < 0 || x > width) return;
      ctx.fillStyle = COLORS.cutEdge;
      ctx.fillRect(x, 0, 1, height);
      ctx.fillRect(x + w - 1, 0, 1, height);
    });

    // Centre line.
    ctx.fillStyle = COLORS.grid;
    ctx.fillRect(0, mid, width, 1);

    // Amplitude columns.
    for (let x = 0; x < width; x++) {
      const startSec = viewStartSec + x * secPerPixel;
      const endSec = startSec + secPerPixel;
      const from = Math.max(0, Math.floor(startSec / secPerWindow));
      const to = Math.min(profile.peaks.length - 1, Math.ceil(endSec / secPerWindow));
      let peak = 0;
      for (let i = from; i <= to; i++) peak = Math.max(peak, profile.peaks[i] ?? 0);
      if (peak <= 0) continue;

      const centreSec = startSec + secPerPixel / 2;
      ctx.fillStyle = inRanges(cuts, centreSec)
        ? COLORS.cutEdge
        : inRanges(silences, centreSec)
          ? COLORS.marginEdge
          : peak >= dbToAmplitude(thresholdDb)
            ? COLORS.speech
            : COLORS.quiet;
      const barHeight = Math.max(1, peak * halfHeight);
      ctx.fillRect(x, mid - barHeight, 1, barHeight * 2);
    }

    // Noise threshold band (cyan complementary to silence orange).
    const thresholdOffset = dbToAmplitude(thresholdDb) * halfHeight;
    ctx.fillStyle = COLORS.thresholdFill;
    ctx.fillRect(0, mid - thresholdOffset, width, thresholdOffset * 2);

    ctx.strokeStyle = COLORS.threshold;
    ctx.setLineDash(thresholdActive ? [] : [4, 4]);
    ctx.lineWidth = thresholdActive ? 2 : 1;
    ctx.beginPath();
    ctx.moveTo(0, mid - thresholdOffset);
    ctx.lineTo(width, mid - thresholdOffset);
    ctx.moveTo(0, mid + thresholdOffset);
    ctx.lineTo(width, mid + thresholdOffset);
    ctx.stroke();
    ctx.setLineDash([]);

    // dB readout riding on the line, so it reads as a handle.
    const label = `${Math.round(thresholdDb)} dB`;
    ctx.font = "600 10px -apple-system, 'Segoe UI', sans-serif";
    const labelWidth = ctx.measureText(label).width + 8;
    const labelY = Math.max(1, mid - thresholdOffset - 15);
    ctx.fillStyle = thresholdActive ? COLORS.threshold : "rgba(20, 22, 28, 0.85)";
    ctx.fillRect(width - labelWidth - 4, labelY, labelWidth, 14);
    ctx.fillStyle = thresholdActive ? COLORS.background : COLORS.threshold;
    ctx.fillText(label, width - labelWidth, labelY + 10.5);

    // Premiere-style playhead as one filled path (no stroke) — white grabber + stem.
    const playheadX = timeToX(playheadSec);
    if (playheadX >= -8 && playheadX <= width + 8) {
      const x = playheadX;
      ctx.fillStyle = COLORS.playhead;
      ctx.beginPath();
      ctx.moveTo(x - 6.5, 0);
      ctx.lineTo(x + 6.5, 0);
      ctx.lineTo(x + 1, 11);
      ctx.lineTo(x + 1, height);
      ctx.lineTo(x - 1, height);
      ctx.lineTo(x - 1, 11);
      ctx.closePath();
      ctx.fill();
    }
  }, [
    profile,
    size,
    viewStartSec,
    viewDurationSec,
    thresholdDb,
    silences,
    cuts,
    playheadSec,
    thresholdActive,
  ]);

  const maxViewStart = Math.max(0, profile.durationSec - viewDurationSec);

  const secAtClientX = useCallback(
    (clientX: number, target: HTMLCanvasElement) => {
      const rect = target.getBoundingClientRect();
      const ratio = (clientX - rect.left) / rect.width;
      return clamp(viewStartSec + ratio * viewDurationSec, 0, profile.durationSec);
    },
    [profile.durationSec, viewDurationSec, viewStartSec]
  );

  /** What a press at this point would grab. */
  const hitTest = useCallback(
    (clientX: number, clientY: number, target: HTMLCanvasElement) => {
      const rect = target.getBoundingClientRect();
      const x = clientX - rect.left;
      const y = clientY - rect.top;
      const playheadX =
        ((playheadSec - viewStartSec) / Math.max(viewDurationSec, 0.001)) *
        rect.width;
      if (Math.abs(x - playheadX) <= PLAYHEAD_HIT_PX) return "scrub" as const;
      if (onThresholdChange) {
        const { mid, halfHeight } = verticalLayout(rect.height);
        const offset = dbToAmplitude(thresholdDb) * halfHeight;
        if (
          Math.abs(y - (mid - offset)) <= THRESHOLD_HIT_PX ||
          Math.abs(y - (mid + offset)) <= THRESHOLD_HIT_PX
        ) {
          return "threshold" as const;
        }
      }
      return "pan" as const;
    },
    [onThresholdChange, playheadSec, thresholdDb, viewDurationSec, viewStartSec]
  );

  const thresholdAtClientY = useCallback(
    (clientY: number, target: HTMLCanvasElement) => {
      const rect = target.getBoundingClientRect();
      const { mid, halfHeight } = verticalLayout(rect.height);
      const amplitude = Math.abs(clientY - rect.top - mid) / Math.max(halfHeight, 1);
      const db = 20 * Math.log10(Math.max(amplitude, 1e-6));
      return clamp(Math.round(db), THRESHOLD_MIN_DB, THRESHOLD_MAX_DB);
    },
    []
  );

  const handlePointerDown = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      event.currentTarget.setPointerCapture(event.pointerId);
      const hit = hitTest(event.clientX, event.clientY, event.currentTarget);
      if (hit === "scrub") {
        dragRef.current = { mode: "scrub" };
        onScrub(secAtClientX(event.clientX, event.currentTarget));
        return;
      }
      if (hit === "threshold") {
        dragRef.current = { mode: "threshold" };
        setThresholdActive(true);
        return;
      }
      dragRef.current = { mode: "pan", x: event.clientX, viewStartSec };
    },
    [hitTest, onScrub, secAtClientX, viewStartSec]
  );

  const handlePointerMove = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      if (!drag) {
        const hit = hitTest(event.clientX, event.clientY, event.currentTarget);
        event.currentTarget.style.cursor =
          hit === "scrub" ? "ew-resize" : hit === "threshold" ? "ns-resize" : "";
        const hover = hit === "threshold";
        if (hover !== thresholdActive) setThresholdActive(hover);
        return;
      }
      if (size.width === 0) return;
      if (drag.mode === "threshold") {
        const db = thresholdAtClientY(event.clientY, event.currentTarget);
        if (db !== thresholdDb) onThresholdChange?.(db);
        return;
      }
      if (drag.mode === "scrub") {
        onScrub(secAtClientX(event.clientX, event.currentTarget));
        return;
      }
      const deltaSec =
        ((drag.x - event.clientX) * viewDurationSec) / size.width;
      onViewStartChange(clamp(drag.viewStartSec + deltaSec, 0, maxViewStart));
    },
    [
      hitTest,
      maxViewStart,
      onScrub,
      onThresholdChange,
      onViewStartChange,
      secAtClientX,
      size.width,
      thresholdActive,
      thresholdAtClientY,
      thresholdDb,
      viewDurationSec,
    ]
  );

  const handlePointerUp = useCallback(
    (event: React.PointerEvent<HTMLCanvasElement>) => {
      const drag = dragRef.current;
      dragRef.current = null;
      if (drag?.mode === "threshold") {
        setThresholdActive(false);
        return;
      }
      if (!drag || drag.mode !== "pan") return;
      // A click without a drag moves the playhead instead of panning.
      if (Math.abs(drag.x - event.clientX) < 3) {
        onScrub(secAtClientX(event.clientX, event.currentTarget));
      }
    },
    [onScrub, secAtClientX]
  );

  return (
    <canvas
      ref={canvasRef}
      className="waveform-canvas"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={() => {
        if (!dragRef.current && thresholdActive) setThresholdActive(false);
      }}
    />
  );
};
