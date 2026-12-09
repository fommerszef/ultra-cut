import { useState } from "react";

export const AddPresetModal = ({
  onCancel,
  onConfirm,
  validate,
}: {
  onCancel: () => void;
  onConfirm: (name: string) => void;
  /** Returns an error message for a name that cannot be used, or null. */
  validate: (name: string) => string | null;
}) => {
  const [name, setName] = useState("");
  const trimmed = name.trim();
  const error = trimmed ? validate(trimmed) : null;
  const canConfirm = Boolean(trimmed) && !error;

  return (
    <div className="modal-backdrop" onClick={onCancel}>
      <div
        className="modal"
        role="dialog"
        aria-label="Add preset"
        onClick={(event) => event.stopPropagation()}
      >
        <h2>Add preset</h2>
        <p className="modal-hint">
          Saves the current manual pacing values as a new custom preset.
        </p>
        <label className="text-field">
          <span>Preset name</span>
          <input
            autoFocus
            type="text"
            value={name}
            placeholder="e.g. Podcast intro"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && canConfirm) onConfirm(trimmed);
              if (event.key === "Escape") onCancel();
            }}
          />
          {error && <em className="field-error">{error}</em>}
        </label>
        <div className="modal-actions">
          <button className="secondary" onClick={onCancel}>
            Cancel
          </button>
          <button
            className="primary"
            disabled={!canConfirm}
            onClick={() => onConfirm(trimmed)}
          >
            Confirm
          </button>
        </div>
      </div>
    </div>
  );
};
