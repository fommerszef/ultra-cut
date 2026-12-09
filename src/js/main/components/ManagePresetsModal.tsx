import { useEffect, useRef, useState } from "react";
import type { PacingPreset } from "../../../shared/types";

/**
 * Rename / delete / overwrite custom pacing presets. Built-ins are not listed —
 * they're constants in presets.ts.
 */
export const ManagePresetsModal = ({
  presets,
  onClose,
  onRename,
  onDelete,
  onOverwrite,
}: {
  presets: PacingPreset[];
  onClose: () => void;
  onRename: (fromName: string, toName: string) => string | null;
  onDelete: (name: string) => void;
  /** Replace saved pacing with the panel's current manual values. */
  onOverwrite: (name: string) => void;
}) => {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  // blur() fires synchronously inside the Escape handler, before the reset
  // draft has rendered, so the blur must be told not to commit.
  const cancelledRef = useRef<string | null>(null);

  useEffect(() => {
    const next: Record<string, string> = {};
    presets.forEach((preset) => {
      next[preset.name] = preset.name;
    });
    setDrafts(next);
    setErrors({});
  }, [presets]);

  const setDraft = (original: string, value: string) => {
    setDrafts((current) => ({ ...current, [original]: value }));
    setErrors((current) => {
      const copy = { ...current };
      delete copy[original];
      return copy;
    });
  };

  const commitRename = (original: string) => {
    if (cancelledRef.current === original) {
      cancelledRef.current = null;
      return;
    }
    const next = (drafts[original] ?? original).trim();
    if (!next) {
      setErrors((current) => ({
        ...current,
        [original]: "Name can't be empty",
      }));
      setDrafts((current) => ({ ...current, [original]: original }));
      return;
    }
    if (next === original) return;
    const error = onRename(original, next);
    if (error) {
      setErrors((current) => ({ ...current, [original]: error }));
      setDrafts((current) => ({ ...current, [original]: original }));
    }
  };

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div
        className="modal modal-wide"
        role="dialog"
        aria-label="Manage presets"
        onClick={(event) => event.stopPropagation()}
      >
        <h2>Manage presets</h2>
        <p className="modal-hint">
          Rename, update from current pacing, or delete custom presets.
        </p>

        {presets.length === 0 ? (
          <p className="modal-empty">No custom presets yet. Use Save next to the presets to add one.</p>
        ) : (
          <ul className="preset-manage-list">
            {presets.map((preset) => {
              const key = preset.name;
              return (
                <li key={key} className="preset-manage-row">
                  <label className="text-field preset-manage-name">
                    <input
                      type="text"
                      aria-label="Preset name"
                      value={drafts[key] ?? key}
                      onChange={(event) => setDraft(key, event.target.value)}
                      onBlur={() => commitRename(key)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.currentTarget.blur();
                        }
                        if (event.key === "Escape") {
                          cancelledRef.current = key;
                          setDraft(key, key);
                          event.currentTarget.blur();
                        }
                      }}
                    />
                    {errors[key] && (
                      <em className="field-error">{errors[key]}</em>
                    )}
                  </label>
                  <button
                    className="secondary"
                    type="button"
                    title="Overwrite this preset with the current Manual pacing values"
                    onClick={() => onOverwrite(key)}
                  >
                    Update
                  </button>
                  <button
                    className="secondary danger"
                    type="button"
                    onClick={() => onDelete(key)}
                  >
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <div className="modal-actions">
          <button className="primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
