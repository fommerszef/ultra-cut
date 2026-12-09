# UltraCut — Build Spec for Claude Opus in Cursor

**Paste this whole document as your first message in Cursor**, in the folder where you've already unpacked bolt-cep. If you can, also drag in the AutoCut screenshots (sections/settings screens) alongside it — the visual layout below is described in words, but the actual screenshots will get you pixel-accurate spacing, colors, and icons faster than my description will.

> **Build status:** Phases 0–5 are done in-repo. See **§10** for shipped vs dropped vs remaining TODO (Transitions cancelled; hard cuts only).

---

## 0. What you're building

**UltraCut**: a silence-removal panel for Adobe Premiere Pro, built as a CEP extension on top of the **bolt-cep** boilerplate (https://github.com/hyperbrew/bolt-cep, React + TypeScript + Vite flavor). It is modeled closely on a commercial tool called **AutoCut Silences** (secondary reference: **FireCut**). The feature: analyze the audio on a timeline, detect silence vs. speech, and let the editor tune detection + cutting behavior before committing to an edit that ripple-deletes (or mutes, or marks) the silent parts — across every track, in sync.

This document is long on purpose. Silence-removal plugins are conceptually simple but fail in two very specific, very avoidable spots: **unreliable multi-track timeline surgery**, and **an audio-analysis approach that doesn't scale to real footage**. Most of what follows exists to steer you around both, because that's almost certainly where a previous attempt at a Premiere plugin got painful. Sections marked ⚠️ are the ones most likely to eat days of debugging if skipped.

Work in the **phases in Section 6**, in order. Don't jump to timeline-cutting code before the audio pipeline and the UI shell are proven to work against a real sequence. After each phase, stop, tell me what you built and exactly how to test it in Premiere, and wait for me before continuing.

---

## 1. ⚠️ Platform reality check — read before writing code

Adobe's own scripting docs (docsforadobe.dev, Adobe-authored content) state that as of November 2025 Premiere Pro's extensibility direction moved to **UXP**, and that "ExtendScript-based integrations are still supported, and the plan is for them to remain so, through September 2026." A changelog note adds that no further changes to the ExtendScript API itself are planned. From today's date that's roughly two months of *official* runway — in practice, extensions already installed in a given Premiere version usually keep running past a docs cutoff, since "supported" mostly describes Adobe's own certification/documentation commitment rather than a kill switch, but it's a real signal worth knowing about going in.

Here's the part that actually matters for this project, though: **UXP's Premiere Pro coverage is still maturing and does not yet expose an equivalent to the QE DOM** — the undocumented interface that is currently the *only* way to do ripple deletes, razor cuts, and other clip-level timeline surgery in Premiere at all (confirmed independently by Adobe's own community forum: "There is no supported DOM that allows for the deletion of clips within a sequence"). So CEP isn't just the easier path for you right now — it's the only one that can build this specific feature today. Your instinct to build on CEP + bolt-cep is correct.

Practical takeaway: build it in CEP as planned, but **keep every Premiere-talking function behind one isolated module** (e.g. `src/jsx/ppro/ppro.ts` plus a thin `timelineEngine.ts` wrapper on the JS side). If a UXP port is ever needed, you rewrite that layer, not the whole UI.

---

## 2. Starting point & assumptions

- Framework: **React** variant of bolt-cep (`package.react.jsonc`). If you set the project up with Vue or Svelte instead, adapt file names below accordingly — the architecture doesn't change.
- Host app: Premiere Pro (`PPRO`). Confirm the app module naming convention by opening `src/jsx/index.ts` — bolt-cep splits host-specific ExtendScript into modules like `aeft/aeft.ts` (After Effects), `ilst/ilst.ts` (Illustrator); Premiere's should be `ppro/ppro.ts` following the same pattern. Verify against what's actually in the repo before assuming.
- Panel entry: `src/js/main/main.tsx`. ExtendScript entry: `src/jsx/main.ts`.
- Calls JS → ExtendScript go through `evalTS()` (typed, preferred). Events ExtendScript → JS go through `dispatchTS()` / `listenTS()` — you will need this for progress reporting during audio analysis and cutting, both of which take real seconds on real footage.
- Node.js is available in the panel via `src/js/lib/node.ts` (`import { fs, path, os } from "../lib/node"`) — this is how you'll read files and shell out to ffmpeg. If it's not working out of the box, check the Node-integration setting in `cep.config.ts`.
- `types-for-adobe` ships with bolt-cep for typed ExtendScript — check what it gives you for the Premiere Pro (`Ppro`) namespace before hand-writing types for the standard DOM.
- Before touching any feature code: `yarn` (or npm/pnpm) install, enable PlayerDebugMode (bolt-cep's README covers this per-OS), `yarn build` once, then `yarn dev`, and confirm an empty panel actually opens under **Window > Extensions > UltraCut** in real Premiere. Don't build on top of an unverified foundation.

---

## 3. Product spec

AutoCut's flow is a **two-page wizard** — "1 Sections" then "2 Settings" — not three separate screens. The waveform preview and the final cut action both live on page 2; the "preview" isn't a separate page, it's page 2 updating live as you move the sliders.

### 3.1 Page 1 — "Define Sections"

Purpose: decide *what* gets analyzed.

- Three mutually-exclusive scope tabs: **Entire timeline** / **In/Out points** / **Selected clips**.
- A checklist of the sequence's audio tracks (A1, A2, A3…) — these are the **guidance tracks**: the ones whose audio is analyzed to *decide where the silences are*. This is a separate concept from which tracks get cut (see 3.3.6) — cutting normally applies to the whole sequence (video + audio, every track) at the time ranges that guidance-track analysis identified as silent. Get this distinction right; it's easy to accidentally only cut the guidance track.
- A mini timeline strip showing: **analyzed sections** (in scope), **ignored sections** (out of scope, e.g. everything outside the chosen in/out range), and, once cuts exist, **sections affected by processes** as a thin marker.
- Primary button: **Validate sections** → advances to page 2. If no valid scope/tracks are chosen, show the inline warning state ("Please define audio sections") instead of a disabled button.

### 3.2 Page 2 — "Settings" (live waveform preview + execute)

Top of page: a **waveform view** of the analyzed audio, zoomable, with playback controls (play, speed 1×/1.2×/1.5×/1.7×/2×) and a legend: **Margins** (a color, e.g. green), **Silences** (the accent color, e.g. deep orange/red), **Noise Threshold** (a horizontal line at the current dB level). Below it, a full-timeline overview strip with a draggable in/out scrubber (defaults to full range) so the user can also restrict *which part of the already-analyzed audio* gets cut, independent of page 1's scope.

Below that, the controls:

| Control | Type | Notes |
|---|---|---|
| **Noise threshold** | Slider, dB, with a **"Calculate by AI"** link/button | See §4.2 for what "Calculate by AI" should actually do (it's a solid heuristic, not literally ML — see note there). Default around −30 dB before any auto-calculation runs. |
| **Presets** | Row of chips: `Calm` `Measured` `Paced` `Energetic` `Jumpy` `+` | Built-in pacing presets. `+` opens an "Add preset" modal (title, text field labeled "Preset name", Cancel/Confirm) that saves the *current* manual-pacing values as a new custom preset. Custom presets appear in their own row with a "Manage presets" link (defer full manage/edit/delete UI to a later phase — see §6). |
| **Remove Silences Longer Than** | Number input, ms | Silence gaps shorter than this are *not* candidates for removal — left alone. |
| **Keep Talks Longer Than** | Number input, ms | A speech island shorter than this is *not* kept as its own beat — it gets absorbed into the surrounding silence and removed along with it. |
| **Margin before / Margin after** | Two number inputs, ms | Shrinks each detected-silence range inward by this much on each side before cutting, so a small buffer of natural silence survives around speech. |
| **Minimum time between cuts** | Toggle + number input, ms | Safety net, independent of the above: if two computed cut boundaries would land closer together than this value, merge them into one larger cut instead of leaving a too-short island between two edits. **Default: OFF** on all built-in presets (ms values still stored for when the user enables it). |
| **Silence Management** | Radio group: `Remove silences` / `Keep silences` / `Mute silences` / `Remove silences but keep spaces` | What actually happens to a silence range when you execute. See §4.4 for the concrete operation behind each. |
| ~~**Transitions**~~ | ~~Radio group: `None` / `J-Cut` / `L-Cut` / `Overlap` / `Constant Power`~~ | **Dropped** — hard cuts only. See §10. |

Bottom: the primary action button — **"Cut and Delete Silences"** (label changes with silence-management mode). A second In/Out scrubber under the summary was in the first draft; **shipped UI keeps a single scrubber** under the waveform.

**My best-effort reading of "Keep silences"** (the screenshots don't make this 100% explicit): it's the non-destructive / dry-run choice — detection still runs and the waveform still shows the result, but pressing the action button makes no structural change to the sequence, maybe dropping sequence markers instead. Treat this as a hypothesis to confirm against the real product if you get a chance to trial it, not a certainty. **Confirmed in product:** Keep = drop red UltraCut markers only.

#### Data model to start from

```ts
type PresetName = "calm" | "measured" | "paced" | "energetic" | "jumpy" | "custom";

interface PacingPreset {
  name: string;
  removeSilencesLongerThanMs: number;
  keepTalksLongerThanMs: number;
  marginBeforeMs: number;
  marginAfterMs: number;
  minTimeBetweenCutsEnabled: boolean;
  minTimeBetweenCutsMs: number;
}

interface Sections {
  scope: "entire_timeline" | "in_out" | "selected_clips";
  guidanceAudioTrackIndices: number[]; // which A-tracks feed detection
}

interface Settings {
  noiseThresholdDb: number;
  activePreset: PresetName;
  pacing: PacingPreset; // active values, editable even when a preset is selected (becomes "custom" on edit)
  silenceManagement: "remove" | "keep" | "mute" | "remove_keep_spaces";
  // transition removed — hard cuts only (§10)
}

interface SilenceRange { startSec: number; endSec: number; } // raw detection
interface CutRange { startSec: number; endSec: number; }     // after duration filter + margins + min-gap merge
```

Suggested starting values for the built-in presets (the **Jumpy** row is taken directly from the reference screenshots; the rest are reasonable extrapolations — tune once you can compare against real footage or the actual AutoCut trial):

| Preset | Remove silences > | Keep talks > | Margin before/after | Min time between cuts |
|---|---|---|---|---|
| Calm | 500 ms | 400 ms | 200 ms | **off**, 2500 ms |
| Measured | 300 ms | 250 ms | 150 ms | **off**, 1900 ms |
| Paced | 180 ms | 150 ms | 100 ms | **off**, 1400 ms |
| Energetic | 120 ms | 100 ms | 70 ms | **off**, 1100 ms |
| **Jumpy (confirmed)** | **80 ms** | **80 ms** | **50 ms** | **off**, 1000 ms |

---

## 4. Technical architecture

### 4.1 Panel ⇄ ExtendScript bridge

Standard bolt-cep pattern — nothing exotic here:

- Read-only queries (list tracks, get sequence duration, get selection) → plain `evalTS()` calls returning small JSON-serializable objects.
- Anything that takes more than ~200ms (audio analysis, cutting) → kick off from `evalTS()`, but have the ExtendScript side call `dispatchTS("progress", { pct, message })` repeatedly, and `listenTS("progress", ...)` on the panel side to drive a real progress bar. Don't make the user stare at a frozen button.

### 4.2 ⚠️ Audio analysis pipeline

This is the first place a naive implementation falls over: you cannot just point Web Audio at "the sequence" — Premiere doesn't expose a mixed-down audio stream through ExtendScript. You have to assemble it yourself, per clip, from source media.

Recommended approach (this mirrors a real, working open-source Premiere silence-remover — see §9):

1. For every `TrackItem` on the selected guidance track(s), within the chosen scope, get: source media file path, the clip's trim (in/out point *in source time*), any speed/rate change, and its position on the timeline.
2. Read the audio for just that trimmed range:
   - Audio-only source files (WAV/MP3/AIFF/AAC) under some sane size cap → read directly via Node `fs`.
   - Video source files → extract audio via a bundled **ffmpeg** binary, piped to stdout as mono WAV (no temp files needed). Make ffmpeg **optional**: if it's not present, skip video-audio analysis gracefully rather than failing the whole feature — this also lets you build and test the rest of the pipeline against audio-only test clips before you've solved ffmpeg bundling at all.
3. Decode each extracted chunk with `AudioContext.decodeAudioData()`, then stitch the chunks into one continuous amplitude-over-time profile aligned to **absolute sequence time** (filling any timeline gaps between clips with silence).
4. If more than one guidance track is selected, combine per-window loudness across tracks by taking the **max** (a moment only counts as silent if *every* selected guidance track is quiet then).
5. Scan in fixed windows (~50ms), taking peak amplitude per window, convert to dB, compare against the noise threshold to get raw `SilenceRange[]`.
6. Apply, in order: the duration filters (remove/keep-longer-than) → shrink by margins → merge-pass for minimum-time-between-cuts → final `CutRange[]`.

**"Calculate by AI"** — despite the marketing name, this is implementable as a solid heuristic, no ML model needed:
- Sample the first few clips (e.g. first 3, ~60s each) on the guidance track(s).
- Build a histogram of per-window dB values.
- Noise floor = 5th percentile, speech level = 70th percentile.
- Suggested threshold = `noiseFloor + 0.3 × (speechLevel − noiseFloor)`, clamped to a sane range (e.g. −55dB to −15dB).
- Let the user drag the slider from there — it's a starting point, not a final answer.

### 4.3 ⚠️ Cutting the timeline

Standard ExtendScript DOM (`app.project.activeSequence...`) can read almost everything but **cannot delete or ripple-delete clips** — this is confirmed directly by Adobe's own developer community ("there is no supported DOM that allows for the deletion of clips within a sequence"). You need the undocumented **QE DOM**: call `app.enableQE()`, then work through `qe.project.getActiveSequence()`.

Two of the operations you need *are* actually documented on the standard DOM, added in Premiere Pro 15.4, and more stable than QE — prefer them where they apply:
- `TrackItem.disabled` (read/write boolean) — standard DOM.
- `TrackItem.move()` — standard DOM.

For razor/split and for removing a clip without shifting everything else, QE DOM appears to be the only route. Exact method signatures are undocumented and can vary — **don't build the whole feature on an assumed signature**. Early in Phase 2 (§6), write a small throwaway test script that logs what's actually available on your installed Premiere version (candidates to try: something like `qeTrack.razor(time)`, `qeClip.remove(false, false)`) and confirm behavior empirically before writing the real feature on top of it. Wrap every QE call in try/catch and surface failures to a visible debug log (§6, Phase 7) — these calls fail silently far more often than you'd like.

**⚠️ The multi-track desync trap:** Premiere's native ripple delete shifts clip positions *per track, independently*. If you ripple-delete the same silence range on the video track and the audio track separately, floating-point/frame-rounding differences between the two operations can leave them a frame or two out of sync — and on a sequence with many cuts, that drift compounds. The fix, in two phases:

- **Phase 1 — remove without shifting.** Razor every track at every silence boundary simultaneously (via QE DOM). Collect references to all the resulting "silence" clip segments across every track. Remove all of them in one batch using a non-rippling remove (i.e. lift, not ripple — leaves an exact-size gap, doesn't move anything else yet).
- **Phase 2 — close the gaps.** For each track independently, snapshot the remaining clips' positions, sort left-to-right, and walk a cursor from time zero, moving each clip left whenever it finds a gap larger than a tiny epsilon (a fraction of a frame). Because every track had removals at *identical* time ranges in phase 1, running the identical cursor-sweep math per track produces identical offsets — so video and audio land back in sync.

This two-phase approach is more code than a naive "ripple delete each range as you find it," but it's the difference between a plugin that works on a 5-track sequence and one that quietly drifts out of sync after cut #40. Worth doing right the first time.

### 4.4 Mapping "Silence Management" modes to operations

| Mode | Operation |
|---|---|
| **Remove silences** | Full two-phase process above: razor + batch non-rippling remove + per-track gap-closing sweep. Destructive, changes sequence duration. |
| **Remove silences but keep spaces** | Phase 1 only (razor + batch remove) — skip the gap-closing sweep. Leaves an exact-size empty gap where the silence was. Sequence duration unchanged. |
| **Mute silences** | Razor pass on **audio tracks only**, then mute/zero the gain on the resulting silence clips (or set `disabled = true` on the audio `TrackItem`s specifically) — video is left completely untouched, sequence duration unchanged. |
| **Keep silences** | No structural change (see the hedge in §3.2) — likely just a dry-run/preview state, possibly dropping sequence markers for review. |

### 4.5 Transitions

**Status: dropped from the shipped product** (user decision). Hard cuts only.

Original stretch plan (kept for reference if revived later):

1. **None** — hard cut. Trivial — this is what ships.
2. **Constant Power** — Premiere built-in audio transition at each audio cut boundary.
3. **J-Cut / L-Cut / Overlap** — need handle frames; fall back to hard cut when handles are insufficient. Multi-track voice “Overlap” (splitting speakers across tracks) was explicitly **not** pursued.

### 4.6 Presets & persistence

Store built-in presets as a static constant. For custom presets and general settings, prefer writing JSON to a file under the extension's own data directory (via Node `fs`/`path`/`os`) over `localStorage` — it's more transparent to debug and survives more CEP edge cases. `localStorage` is a fine fallback if you want something simpler for a first pass.

### 4.7 Waveform UI

Don't hand-roll zoomable waveform rendering with region highlighting from scratch if you can avoid it — **wavesurfer.js** is a well-maintained library built for almost exactly this (has a regions plugin well suited to drawing the silence/margin overlays). Worth evaluating before committing to a custom `<canvas>` implementation, though a custom canvas is also fine if you'd rather keep the dependency list small — your call once you're in Phase 3.

---

## 5. Visual design

Match AutoCut's reference screenshots closely:

- Near-black background (dark navy/charcoal, roughly `#0e1015`–`#14161c`).
- Vivid orange accent (`#ff5f1f`–`#ff6a1f` range) for primary actions, selected radio states, active preset chips, the timeline scrubber, and silence blocks in the waveform.
- Muted slate/grey (`#1c1f26`-ish) for unselected chips, inputs, and secondary buttons.
- White/light-grey primary text, dimmer grey for labels and secondary text.
- A secondary accent (green works, per the reference) reserved for "Margins" and "kept/talk" regions in the waveform, so it's visually distinct from the orange "this will be cut" signal.
- Noise threshold on the **waveform only**: cyan-blue complementary to the orange accent (`#2ec4e6`), with a soft fill band between the ±threshold lines. The Noise threshold **slider** stays orange with the rest of the chrome.
- Thin horizontal sliders with a circular thumb; simple radio dots; step indicator at the top ("1 Sections — 2 Settings") with a checkmark on completed steps.

---

## 6. Build plan — work in phases, confirm before moving on

**Phase 0 — Skeleton.** Explore the actual repo structure (it may have moved on from what's described above — adjust if so). Install, enable PlayerDebugMode, build, `yarn dev`, confirm an empty panel opens in real Premiere. Wire one trivial `evalTS()` round trip (e.g. a button that fetches and displays `app.project.name`) to prove the bridge works end to end. Don't proceed until this is confirmed working in actual Premiere, not just the browser preview.

**Phase 1 — Static UI shell.** Build the two-page wizard with the full visual language from §5, all controls from §3 present and interactive, backed by local mock state only. No real sequence data yet.

**Phase 2 — Real sequence introspection.** ExtendScript functions to enumerate real tracks, sequence duration, in/out points, current selection. Wire page 1 to real data. Confirm `app.enableQE()` and basic QE track/clip traversal work on the actual installed Premiere version — this is where you write the throwaway probe script from §4.3.

**Phase 3 — Audio analysis pipeline.** The pipeline from §4.2. Build and test against a short (10–30s) audio-only test clip before trying anything longer or video-sourced. Get the real waveform + silence overlay rendering on page 2, replacing Phase 1's mock waveform. Budget real time here — this is the most algorithmically involved phase.

**Phase 4 — Live detection + presets.** Wire every control on page 2 (threshold, presets, manual ms fields, min-time-between-cuts) to reactively recompute `CutRange[]` and update the waveform overlay. Implement built-in presets and basic custom-preset save/load; defer the "Manage presets" edit/delete UI.

**Phase 5 — ⚠️ Timeline surgery.** Build in increasing order of risk: (a) **Keep/Markers** mode first — safest, and a great way to visually sanity-check the whole detection pipeline directly on a real timeline before anything destructive happens; (b) **Mute**; (c) **Remove but keep spaces**; (d) full **Remove**, using the two-phase technique from §4.3. Add real progress reporting via `dispatchTS`/`listenTS`. Explicitly test Premiere's native Undo (Ctrl+Z) against your QE-based operations — if it doesn't cleanly restore state, add your own safety net (e.g. prompt to save, or duplicate the sequence before a destructive run).

**Phase 6 — Transitions.** ~~Constant Power first, then J-Cut/L-Cut/Overlap…~~ **Cancelled** — see §10. Do not implement.

**Phase 7 — Polish.** Edge cases (no sequence open, no audio tracks, video-only sequence, zero detected silences). In-panel diagnostics drawer is largely done. Remaining: fuller edge-case hardening, **Manage presets** edit/delete UI, optional reliable Undo UX, package with `yarn zxp` when ready to distribute.

**MVP acceptance test:** load a real interview-style clip with 2–3 audio tracks, run detection, watch the waveform accurately highlight silence, adjust the threshold and watch it update live, run "Remove silences" with margins (and optionally minimum-time-between-cuts) applied, and get a ripple-deleted result where every track is still in sync. Prefer duplicating the sequence before the first destructive run — Ctrl+Z is unreliable on QE ops on some builds.

---

## 10. Build status & product decisions (Aug 2026)

Living log of what shipped, what we added beyond the original spec, what we dropped, and what’s still open. Prefer this section over older “stretch goal” wording when they conflict.

### Done (Phases 0–5 + polish)

| Area | Status |
|---|---|
| CEP / bolt-cep skeleton, bridge, PlayerDebugMode | Done |
| Two-page UI (Sections → Settings) | Done |
| Sequence introspection + QE probe | Done |
| Audio analysis (WAV via `fs`, video via bundled ffmpeg → `pipe:1`) | Done |
| Live threshold / pacing / presets + custom preset **add** | Done |
| Silence modes: Keep (markers), Mute, Remove-keep-spaces, full Remove (two-phase) | Done |
| Progress via `dispatchTS` / `listenTS` | Done |
| Diagnostics drawer / debug log | Done |
| Settings JSON under `%AppData%\UltraCut\` | Done |

### Added beyond the original prompt

- **Guidance-track waveform playback** via cached `AudioBuffer`s (`timelineAudio.ts`) — not Premiere’s mixer; preview only.
- **Premiere-style playhead** grabber on waveform + scrubber; single In/Out scrubber (I/O caps).
- **Cyan noise-threshold band** on waveform (lines + fill); orange slider chrome.
- **Clear preview audio cache** button (frees decoded buffers; ffmpeg never wrote temp files).
- **Empty-head / zoom fix**: page-2 In→Out focuses real clip content ∩ scope; zoom 1× fills In→Out, not the whole sequence.
- **QE razor strategy** that works on this build: `sequence.setPlayerPosition(ticks)` then `qeTrack.razor(qeSequence.CTI.timecode)` (string only).
- **zeroPoint / In-Out normalization** for absolute vs relative Premiere times.
- **min-time-between-cuts default OFF** on all built-in presets.
- Warning copy to **duplicate the sequence** before first destructive run.

### Explicitly dropped / deferred

| Item | Decision |
|---|---|
| **Transitions UI** (None / J-Cut / L-Cut / Overlap / Constant Power) | **Dropped** — hard cuts only |
| **Overlap** as multi-track voice split | **Not pursued** |
| **wavesurfer.js** | Skipped — custom `<canvas>` waveform |
| **Duplicate bottom In/Out scrubber** | Removed (was the same control twice) |
| **Manage presets** (edit/delete UI) | **Done** — rename, update from current pacing, delete |
| **Reliable single Ctrl+Z** for QE surgery | No solid undo-group API on the tested build; duplicate-sequence is the safety net |
| **UXP port** | Out of scope while QE is CEP-only |

### Still TODO / nice-to-have

1. **Edge-case hardening** — empty sequence, no audio, video-only, zero silences, clearer empty states.
2. **Undo UX** — optional panel “Undo last UltraCut” via whatever `qe.project.undo()` (or similar) exists on a given build; or stronger pre-flight “duplicate sequence?” dialog.
3. **ZXP packaging** — `yarn zxp` when distributing outside the symlink/dev install.
4. **Optional:** analysis progress bar polish; release versioning / strip “PHASE 5A” header tag when leaving verification mode.

**Practical verdict:** core silence-removal product is usable. Remaining work is polish and packaging, not another surgery mode — unless Transitions are revived later.

## 7. Pitfalls checklist

- bolt-cep compiles modern TS/ES6 down to ES3 for you in the ExtendScript layer — you don't need to hand-write ES3, but if you ever add raw `.jsx` outside that pipeline (via the `scriptPath`/`copyAssets` escape hatches), that code *does* need to be ES3 (`var`, no arrow functions, no template literals).
- QE DOM signatures are undocumented and can be version-dependent — probe empirically (§4.3), never assume.
- Naive per-track ripple delete desyncs audio/video on multi-track sequences — use the two-phase technique (§4.3), don't simplify it away.
- `evalTS`/`evalScript` calls can fail silently — always check/await results and surface errors to a visible log, never assume success.
- Long operations need real progress feedback (`dispatchTS`/`listenTS`) or the panel will feel broken.
- QE-based edits may not participate cleanly in Premiere's native Undo — verify this explicitly in Phase 5, and don't ship a destructive "Remove" action without a safety net.
- Bundling ffmpeg means shipping per-platform binaries as sidecar assets — bolt-cep's `copyAssets` / `copyZipAssets` in `cep.config.ts` is the mechanism for this. Keep ffmpeg optional so the rest of the pipeline is testable without it.

---

## 8. Naming / config

- Suggested extension ID: `com.ultracut.panel` (adjust in `cep.config.ts`).
- Panel display name: `UltraCut`.
- Keep the "Timeline engine" (QE DOM + standard DOM cutting logic) in its own module, separate from UI code and separate from the audio-analysis module — three clean layers: **UI (React) → analysis engine (JS/Node/ffmpeg) → timeline engine (ExtendScript/QE)**, talking only through the typed `evalTS`/`dispatchTS` bridge.

---

## 9. Sources used for this spec

- bolt-cep — https://github.com/hyperbrew/bolt-cep (project structure, `evalTS`/`dispatchTS`, Node integration, asset bundling)
- Premiere Pro Scripting Guide — https://ppro-scripting.docsforadobe.dev/ (standard DOM reference, `TrackItem.disabled`/`.move()`, the UXP transition note)
- DeadAir (open-source Premiere silence-remover, MIT) — https://github.com/nzalexgarciagil-ctrl/deadair-premiere (confirms the QE-DOM-for-ripple-delete approach, the two-phase A/V-sync technique, and the audio-extraction pipeline this spec is based on — worth reading directly if you want another reference implementation alongside AutoCut's UI)
