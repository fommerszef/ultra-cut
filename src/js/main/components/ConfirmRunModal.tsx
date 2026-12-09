import { useEffect, type ReactNode } from "react";
import { formatDuration, formatTime } from "../lib/format";
import { Checkbox } from "./controls";
import { WarningIcon } from "./icons";

/**
 * Last stop before the timeline is edited: the numbers, what will happen, and
 * a one-click backup copy of the sequence. Enter confirms, Escape cancels.
 */
export const ConfirmRunModal = ({
  title,
  confirmLabel,
  icon,
  description,
  cutsCount,
  affectedSec,
  resultSec,
  sequenceName,
  backup,
  onBackupChange,
  onCancel,
  onConfirm,
}: {
  title: string;
  confirmLabel: string;
  icon: ReactNode;
  description: string;
  cutsCount: number;
  affectedSec: number;
  /** Sequence length afterwards; null when the duration does not change. */
  resultSec: number | null;
  sequenceName: string;
  backup: boolean;
  onBackupChange: (backup: boolean) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) => {
  // Nothing is focused on purpose: a reflex Space ("play") must never confirm
  // a destructive edit. Enter is the one deliberate key that does.
  useEffect(() => {
    (document.activeElement as HTMLElement | null)?.blur?.();
  }, []);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const onControl =
        !!target && (target.tagName === "BUTTON" || target.tagName === "INPUT");
      if (event.key === "Escape") {
        event.preventDefault();
        onCancel();
      } else if (event.key === "Enter" && !onControl) {
        event.preventDefault();
        onConfirm();
      } else if (event.key === " " && !onControl) {
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [onCancel, onConfirm]);

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div
        className="modal modal-confirm"
        role="dialog"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{title}</h2>
        <p className="modal-hint">{description}</p>

        <dl className="confirm-stats">
          <div>
            <dt>Cuts</dt>
            <dd>{cutsCount}</dd>
          </div>
          <div>
            <dt>Silence</dt>
            <dd>{formatDuration(affectedSec)}</dd>
          </div>
          <div>
            <dt>Result</dt>
            <dd>{resultSec === null ? "same length" : formatTime(resultSec)}</dd>
          </div>
        </dl>

        <Checkbox
          checked={backup}
          onChange={onBackupChange}
          label="Keep a backup copy of the sequence"
          hint={`Duplicates “${sequenceName}” in the project first, so you can always go back.`}
        />

        {!backup && (
          <p className="modal-warn">
            <WarningIcon size={14} />
            Without a backup, only Ctrl+Z can undo this.
          </p>
        )}

        <div className="modal-actions">
          <button className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button className="primary" onClick={onConfirm} title="Enter">
            {icon}
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
