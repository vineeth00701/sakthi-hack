// Pure state and rules for the annotation editor. No DOM, no network.
// Rules enforced here, not only in the UI:
// - AI suggestions live in their own list. Accepting one creates an UNVERIFIED label.
// - Editing a label clears its verification. A changed label must be checked again.
// - Verification needs a verifier name and a timestamp, and the label must pass validation with no errors.
// - Export includes verified labels only. It is refused if any VERIFIED label has a validation error;
//   unfinished unverified work never blocks the export of the verified labels.
import {
  validateAnnotations,
  type Annotation,
  type AnnotationClass,
  type ManifestImage,
  type ValidationReport,
} from "./annotations";
import type { Box } from "./types";

export interface Suggestion {
  id: string;
  drawing_id: string;
  class: AnnotationClass;
  text: string;
  bbox: Box;
  confidence: number;
  /** Always "ai". Suggestions are never labels until a person accepts them. */
  source: "ai";
}

export interface DrawingState {
  drawing_id: string;
  drawing_sha256: string;
  width: number;
  height: number;
  labels: Annotation[];
  suggestions: Suggestion[];
}

export type EditorState = Record<string, DrawingState>;

export type Result = { ok: true; state: EditorState } | { ok: false; reason: string };

export const MIN_BOX = 2;

/** Clamps a box to the drawing and enforces a minimum size. Returns null when it cannot fit. */
export function clampBox(box: Box, width: number, height: number): Box | null {
  let [x1, y1, x2, y2] = box;
  if (x2 < x1) [x1, x2] = [x2, x1];
  if (y2 < y1) [y1, y2] = [y2, y1];
  x1 = Math.max(0, Math.min(x1, width));
  x2 = Math.max(0, Math.min(x2, width));
  y1 = Math.max(0, Math.min(y1, height));
  y2 = Math.max(0, Math.min(y2, height));
  if (x2 - x1 < MIN_BOX || y2 - y1 < MIN_BOX) return null;
  return [Math.round(x1), Math.round(y1), Math.round(x2), Math.round(y2)];
}

export function startDrawing(
  state: EditorState,
  image: ManifestImage,
  existing?: DrawingState,
): EditorState {
  if (state[image.file]) return state;
  return {
    ...state,
    [image.file]: existing ?? {
      drawing_id: image.file,
      drawing_sha256: image.sha256,
      width: image.width,
      height: image.height,
      labels: [],
      suggestions: [],
    },
  };
}

function updateDrawing(
  state: EditorState,
  drawingId: string,
  fn: (d: DrawingState) => DrawingState,
): Result {
  const d = state[drawingId];
  if (!d) return { ok: false, reason: `Drawing "${drawingId}" is not open.` };
  return { ok: true, state: { ...state, [drawingId]: fn(d) } };
}

export function addLabel(
  state: EditorState,
  drawingId: string,
  bbox: Box,
  cls: AnnotationClass,
  id: string,
): Result {
  return updateDrawing(state, drawingId, (d) => {
    const clamped = clampBox(bbox, d.width, d.height);
    if (!clamped) return d;
    const label: Annotation = {
      id,
      drawing_id: d.drawing_id,
      drawing_sha256: d.drawing_sha256,
      class: cls,
      text: "",
      bbox: clamped,
      nominal: null,
      upper_tol: null,
      lower_tol: null,
      unit: null,
      verified: false,
      verified_by: null,
      verified_at: null,
      notes: "",
    };
    return { ...d, labels: [...d.labels, label] };
  });
}

/** Moves a label by a pixel offset, keeping it inside the drawing. */
export function moveLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  dx: number,
  dy: number,
): Result {
  return changeLabelBox(
    state,
    drawingId,
    id,
    (b) => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy],
    true,
  );
}

export type Corner = "nw" | "ne" | "sw" | "se";

/** Drags one corner to a point in image pixels. */
export function resizeLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  corner: Corner,
  x: number,
  y: number,
): Result {
  return changeLabelBox(
    state,
    drawingId,
    id,
    (b) => {
      const [x1, y1, x2, y2] = b;
      if (corner === "nw") return [x, y, x2, y2];
      if (corner === "ne") return [x1, y, x, y2];
      if (corner === "sw") return [x, y1, x2, y];
      return [x1, y1, x, y];
    },
    false,
  );
}

function changeLabelBox(
  state: EditorState,
  drawingId: string,
  id: string,
  fn: (b: Box) => Box,
  translate: boolean,
): Result {
  return updateDrawing(state, drawingId, (d) => {
    const label = d.labels.find((l) => l.id === id);
    if (!label) return d;
    const next = fn(label.bbox);
    const box = translate
      ? keepInside(next, label.bbox, d.width, d.height)
      : clampBox(next, d.width, d.height);
    if (!box) return d;
    const changed = box.some((v, i) => v !== label.bbox[i]);
    return {
      ...d,
      labels: d.labels.map((l) =>
        l.id === id ? { ...l, bbox: box, ...(changed ? unverifiedPatch : {}) } : l,
      ),
    };
  });
}

/** A translated box stays the same size; it is clipped at the edges instead of shrinking. */
function keepInside(next: Box, original: Box, width: number, height: number): Box | null {
  const w = original[2] - original[0];
  const h = original[3] - original[1];
  const x1 = Math.max(0, Math.min(next[0], width - w));
  const y1 = Math.max(0, Math.min(next[1], height - h));
  return [x1, y1, x1 + w, y1 + h];
}

const unverifiedPatch = { verified: false, verified_by: null, verified_at: null } as const;

/** Editable fields only. Verification fields cannot be set through this function. */
export type LabelPatch = Partial<
  Pick<Annotation, "class" | "text" | "nominal" | "upper_tol" | "lower_tol" | "unit" | "notes">
>;

export function updateLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  patch: LabelPatch,
): Result {
  return updateDrawing(state, drawingId, (d) => {
    const before = d.labels.find((l) => l.id === id);
    if (!before) return d;
    const changed = (Object.keys(patch) as (keyof LabelPatch)[]).some(
      (k) => patch[k] !== before[k],
    );
    return {
      ...d,
      labels: d.labels.map((l) =>
        l.id === id ? { ...l, ...patch, ...(changed ? unverifiedPatch : {}) } : l,
      ),
    };
  });
}

export function deleteLabel(state: EditorState, drawingId: string, id: string): Result {
  return updateDrawing(state, drawingId, (d) => ({
    ...d,
    labels: d.labels.filter((l) => l.id !== id),
  }));
}

/** Records a person's verification. Fails unless the label has no validation errors. */
export function verifyLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  verifier: string,
  at: string,
  manifest: ManifestImage[],
): Result {
  const name = verifier.trim();
  if (!name) return { ok: false, reason: "Enter the verifier's name before verifying." };
  const d = state[drawingId];
  if (!d) return { ok: false, reason: `Drawing "${drawingId}" is not open.` };
  const label = d.labels.find((l) => l.id === id);
  if (!label) return { ok: false, reason: "That label no longer exists." };
  const report = validateAnnotations(
    [{ ...label, verified: true, verified_by: name, verified_at: at }],
    manifest,
  );
  if (!report.valid) return { ok: false, reason: report.errors.map((e) => e.message).join(" ") };
  return updateDrawing(state, drawingId, (dd) => ({
    ...dd,
    labels: dd.labels.map((l) =>
      l.id === id ? { ...l, verified: true, verified_by: name, verified_at: at } : l,
    ),
  }));
}

export function unverifyLabel(state: EditorState, drawingId: string, id: string): Result {
  return updateDrawing(state, drawingId, (d) => ({
    ...d,
    labels: d.labels.map((l) => (l.id === id ? { ...l, ...unverifiedPatch } : l)),
  }));
}

/** Turns a suggestion into an UNVERIFIED label. It still needs a person to verify it. */
export function acceptSuggestion(
  state: EditorState,
  drawingId: string,
  suggestionId: string,
  labelId: string,
): Result {
  return updateDrawing(state, drawingId, (d) => {
    const s = d.suggestions.find((x) => x.id === suggestionId);
    if (!s) return d;
    const label: Annotation = {
      id: labelId,
      drawing_id: d.drawing_id,
      drawing_sha256: d.drawing_sha256,
      class: s.class,
      text: s.text,
      bbox: s.bbox,
      nominal: null,
      upper_tol: null,
      lower_tol: null,
      unit: null,
      verified: false,
      verified_by: null,
      verified_at: null,
      notes: `Accepted from AI suggestion (confidence ${s.confidence.toFixed(2)}). Not verified.`,
    };
    return {
      ...d,
      labels: [...d.labels, label],
      suggestions: d.suggestions.filter((x) => x.id !== suggestionId),
    };
  });
}

export function rejectSuggestion(
  state: EditorState,
  drawingId: string,
  suggestionId: string,
): Result {
  return updateDrawing(state, drawingId, (d) => ({
    ...d,
    suggestions: d.suggestions.filter((x) => x.id !== suggestionId),
  }));
}

export function validateDrawing(
  state: EditorState,
  drawingId: string,
  manifest: ManifestImage[],
): ValidationReport | null {
  const d = state[drawingId];
  if (!d) return null;
  return validateAnnotations(d.labels, manifest);
}

export type DrawingStatus = "not_started" | "in_progress" | "complete";

export interface DrawingProgress {
  drawing_id: string;
  split: ManifestImage["split"] | null;
  labels: number;
  verified: number;
  unverified: number;
  suggestions: number;
  status: DrawingStatus;
}

/**
 * A drawing is complete when it has at least one verified label and nothing left to check:
 * no unverified labels and no pending AI suggestions. A drawing with no labels is not started.
 */
export function drawingProgress(state: EditorState, manifest: ManifestImage[]): DrawingProgress[] {
  const splitOf = new Map(manifest.map((m) => [m.file, m.split]));
  return Object.values(state)
    .map((d) => {
      const verified = d.labels.filter((l) => l.verified).length;
      const unverified = d.labels.length - verified;
      const status: DrawingStatus =
        d.labels.length === 0 && d.suggestions.length === 0
          ? "not_started"
          : verified > 0 && unverified === 0 && d.suggestions.length === 0
            ? "complete"
            : "in_progress";
      return {
        drawing_id: d.drawing_id,
        split: splitOf.get(d.drawing_id) ?? null,
        labels: d.labels.length,
        verified,
        unverified,
        suggestions: d.suggestions.length,
        status,
      };
    })
    .sort((a, b) => a.drawing_id.localeCompare(b.drawing_id));
}

/** Completed and total drawings, per split, from the manifest (drawings never opened count as not started). */
export function splitProgress(state: EditorState, manifest: ManifestImage[]) {
  const progress = new Map(drawingProgress(state, manifest).map((p) => [p.drawing_id, p]));
  const out: Record<
    "train" | "val" | "test",
    { drawings: number; complete: number; in_progress: number; verified_labels: number }
  > = {
    train: { drawings: 0, complete: 0, in_progress: 0, verified_labels: 0 },
    val: { drawings: 0, complete: 0, in_progress: 0, verified_labels: 0 },
    test: { drawings: 0, complete: 0, in_progress: 0, verified_labels: 0 },
  };
  for (const m of manifest) {
    const row = out[m.split];
    row.drawings += 1;
    const p = progress.get(m.file);
    if (!p) continue;
    row.verified_labels += p.verified;
    if (p.status === "complete") row.complete += 1;
    else if (p.status === "in_progress") row.in_progress += 1;
  }
  return out;
}

/**
 * Verified labels for evaluation and YOLO. Refused when a verified label has a validation error, so a
 * broken verified label cannot reach the dataset. Unverified work in progress is left out, not blocking.
 */
export function exportVerified(
  state: EditorState,
  manifest: ManifestImage[],
): { ok: true; annotations: Annotation[] } | { ok: false; reasons: string[] } {
  const verified = Object.values(state)
    .flatMap((d) => d.labels)
    .filter((l) => l.verified);
  const report = validateAnnotations(verified, manifest);
  if (!report.valid)
    return { ok: false, reasons: report.errors.map((e) => `${e.annotation_id}: ${e.message}`) };
  return { ok: true, annotations: verified };
}

export const DRAFT_FORMAT = "pivot-annotation-draft" as const;

export interface DraftDocument {
  format: typeof DRAFT_FORMAT;
  version: 1;
  saved_at: string;
  drawings: DrawingState[];
}

export function toDraft(state: EditorState, savedAt: string): DraftDocument {
  return { format: DRAFT_FORMAT, version: 1, saved_at: savedAt, drawings: Object.values(state) };
}

/**
 * Loads a saved draft. Every drawing must exist in the manifest with the same SHA-256 and size,
 * so a draft cannot attach to a different file. Labels are loaded as saved; nothing is changed.
 */
export function fromDraft(json: unknown, manifest: ManifestImage[]): Result {
  if (!json || typeof json !== "object" || (json as { format?: unknown }).format !== DRAFT_FORMAT)
    return { ok: false, reason: "This is not a PIVOT annotation draft." };
  const doc = json as DraftDocument;
  if (doc.version !== 1 || !Array.isArray(doc.drawings))
    return { ok: false, reason: "Unsupported draft version." };
  const byFile = new Map(manifest.map((m) => [m.file, m]));
  const state: EditorState = {};
  for (const d of doc.drawings) {
    const image = byFile.get(d.drawing_id);
    if (!image)
      return { ok: false, reason: `Drawing "${d.drawing_id}" is not in the dataset manifest.` };
    if (image.sha256 !== d.drawing_sha256)
      return {
        ok: false,
        reason: `Drawing "${d.drawing_id}" does not match its recorded SHA-256.`,
      };
    if (image.width !== d.width || image.height !== d.height)
      return { ok: false, reason: `Drawing "${d.drawing_id}" has a different size.` };
    state[d.drawing_id] = d;
  }
  return { ok: true, state };
}

/** Keyboard shortcuts. Returns the action name, or null when the key has no action. */
export type EditorAction =
  | "draw"
  | "select"
  | "delete"
  | "verify"
  | "unverify"
  | "next_unverified"
  | "escape"
  | "save"
  | "nudge_left"
  | "nudge_right"
  | "nudge_up"
  | "nudge_down";

export function actionForKey(
  key: string,
  mods: { ctrl?: boolean; shift?: boolean } = {},
): EditorAction | null {
  if (mods.ctrl && key.toLowerCase() === "s") return "save";
  if (mods.ctrl) return null;
  switch (key) {
    case "d":
    case "D":
      return "draw";
    case "v":
    case "V":
      return "verify";
    case "u":
    case "U":
      return "unverify";
    case "n":
    case "N":
      return "next_unverified";
    case "s":
    case "S":
      return "select";
    case "Delete":
    case "Backspace":
      return "delete";
    case "Escape":
      return "escape";
    case "ArrowLeft":
      return "nudge_left";
    case "ArrowRight":
      return "nudge_right";
    case "ArrowUp":
      return "nudge_up";
    case "ArrowDown":
      return "nudge_down";
    default:
      return null;
  }
}
