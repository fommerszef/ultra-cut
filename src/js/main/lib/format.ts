export const formatTime = (seconds: number) => {
  if (!isFinite(seconds) || seconds < 0) return "0:00.00";
  const minutes = Math.floor(seconds / 60);
  const rest = seconds - minutes * 60;
  return `${minutes}:${rest.toFixed(2).padStart(5, "0")}`;
};

export const formatDuration = (seconds: number) => {
  if (!isFinite(seconds) || seconds <= 0) return "0 ms";
  if (seconds < 1) return `${Math.round(seconds * 1000)} ms`;
  return `${seconds.toFixed(1)} s`;
};

export const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));
