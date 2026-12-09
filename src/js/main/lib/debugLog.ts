import { useCallback, useState } from "react";

export interface LogEntry {
  id: number;
  time: string;
  label: string;
  ok: boolean;
  body: string;
}

/**
 * Every ExtendScript call and its result, kept for the diagnostics drawer.
 * Phase 7 grows this into the full in-panel debug log (§6).
 */
export const useDebugLog = () => {
  const [entries, setEntries] = useState<LogEntry[]>([]);

  const log = useCallback((label: string, ok: boolean, body: string) => {
    // Cap single bodies: full clip-scan JSON can be MBs and is kept in state
    // + rendered in the drawer. Keep the head, note the truncation.
    const MAX_BODY = 12000;
    const trimmed =
      body.length > MAX_BODY
        ? `${body.slice(0, MAX_BODY)}\n… [truncated ${body.length - MAX_BODY} chars — see CEP console for full]`
        : body;
    const entry: LogEntry = {
      id: Date.now() + Math.random(),
      time: new Date().toLocaleTimeString(),
      label,
      ok,
      body: trimmed,
    };
    // Mirrored to the CEP console so it is visible at localhost:8860 too.
    if (ok) {
      console.log(`[UltraCut] ${label}\n${body}`);
    } else {
      console.error(`[UltraCut] ${label}\n${body}`);
    }
    setEntries((current) => [entry, ...current].slice(0, 40));
  }, []);

  const clear = useCallback(() => setEntries([]), []);

  return { entries, log, clear };
};

export const entriesToText = (entries: LogEntry[]) =>
  entries
    .slice()
    .reverse()
    .map((entry) => `[${entry.time}] ${entry.ok ? "OK" : "FAIL"} ${entry.label}\n${entry.body}`)
    .join("\n\n");
