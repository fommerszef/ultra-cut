import { entriesToText, type LogEntry } from "../lib/debugLog";
import { CloseIcon, CopyIcon, RefreshIcon, TrashIcon } from "./icons";

export const DiagnosticsDrawer = ({
  entries,
  busy,
  isLive,
  onRefreshSequence,
  onRunProbe,
  onClear,
  onClose,
}: {
  entries: LogEntry[];
  busy: boolean;
  isLive: boolean;
  onRefreshSequence: () => void;
  onRunProbe: () => void;
  onClear: () => void;
  onClose: () => void;
}) => {
  const copy = () => {
    const textarea = document.createElement("textarea");
    textarea.value = entriesToText(entries);
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand("copy");
    } catch (error) {
      console.error("Copy failed", error);
    }
    document.body.removeChild(textarea);
  };

  return (
    <div className="drawer">
      <header className="drawer-head">
        <h2>Diagnostics</h2>
        <div className="drawer-actions">
          <button className="secondary" disabled={busy} onClick={onRefreshSequence}>
            <RefreshIcon size={12} />
            Sequence
          </button>
          <button className="secondary" disabled={busy || !isLive} onClick={onRunProbe}>
            QE probe
          </button>
          <button
            className="secondary"
            disabled={!entries.length}
            onClick={copy}
            title="Copy the whole log, e.g. for a bug report"
          >
            <CopyIcon size={12} />
            Copy
          </button>
          <button className="secondary" disabled={!entries.length} onClick={onClear}>
            <TrashIcon size={12} />
            Clear
          </button>
          <button className="icon-button is-ghost" onClick={onClose} title="Close" aria-label="Close">
            <CloseIcon size={14} />
          </button>
        </div>
      </header>

      {!isLive && (
        <p className="drawer-note">
          Running outside Premiere — the QE probe needs the panel open in
          Premiere Pro.
        </p>
      )}

      <div className="drawer-log">
        {entries.length === 0 ? (
          <p className="drawer-note">No calls logged yet.</p>
        ) : (
          entries.map((entry) => (
            <article
              key={entry.id}
              className={entry.ok ? "log-entry" : "log-entry is-error"}
            >
              <header>
                <span className="log-label">{entry.label}</span>
                <span className="log-time">{entry.time}</span>
              </header>
              <pre>{entry.body}</pre>
            </article>
          ))
        )}
      </div>
    </div>
  );
};
