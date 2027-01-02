// Pure state and rules for the annotation editor. No DOM, no network.
// Rules enforced here, not only in the UI:
// - AI suggestions live in their own list. Accepting one creates an UNVERIFIED label (origin ai_accepted).
// - Editing a label (its text, values, class or box) clears its verification and records the event in its history.
//   An AI-accepted label that a person edits becomes ai_reviewed. It is still not verified.
// - Verification needs an authenticated user id and a name, and the label must pass validation with no errors.
// - Verification history is append-only. Nothing in this module removes an event from it.
// - Drawing hashes and sizes are checked against the manifest before a draft is loaded, a label is verified, or labels are exported.
// - Export includes verified labels only. It is refused if any drawing fails its hash check, or any verified label is invalid.
import {
  validateAnnotations,
  type Annotation,
  type AnnotationClass,
  type ManifestImage,
  type ValidationReport,
  type VerificationEvent,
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

/** Clears a label's verification and keeps the reason in its history. Unverified labels are returned unchanged. */
function invalidate(label: Annotation, at: string, reason: string): Annotation {
  if (!label.verified) return label;
  const event: VerificationEvent = {
    action: "invalidated",
    by: label.verified_by,
    user_id: label.verified_user_id ?? null,
    at,
    reason,
  };
  return {
    ...label,
    verified: false,
    verified_by: null,
    verified_at: null,
    verified_user_id: null,
    history: [...(label.history ?? []), event],
  };
}

/** A person changed an AI-accepted label: it is now reviewed, not merely accepted. */
function reviewed(label: Annotation): Annotation {
  return label.origin === "ai_accepted" ? { ...label, origin: "ai_reviewed" } : label;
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
      verified_user_id: null,
      notes: "",
      origin: "manual",
      history: [],
    };
    return { ...d, labels: [...d.labels, label] };
  });
}

/** Moves a label by a pixel offset, keeping its size and keeping it inside the drawing. */
export function moveLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  dx: number,
  dy: number,
  at: string = new Date().toISOString(),
): Result {
  return changeLabelBox(
    state,
    drawingId,
    id,
    (b) => [b[0] + dx, b[1] + dy, b[2] + dx, b[3] + dy],
    true,
    at,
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
  at: string = new Date().toISOString(),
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
    at,
  );
}

function changeLabelBox(
  state: EditorState,
  drawingId: string,
  id: string,
  fn: (b: Box) => Box,
  translate: boolean,
  at: string,
): Result {
  return updateDrawing(state, drawingId, (d) => {
    const label = d.labels.find((l) => l.id === id);
    if (!label) return d;
    const next = fn(label.bbox);
    const box = translate
      ? keepInside(next, label.bbox, d.width, d.height)
      : clampBox(next, d.width, d.height);
    if (!box) return d;
    if (box.every((v, i) => v === label.bbox[i])) return d;
    const moved = reviewed(invalidate({ ...label, bbox: box }, at, "Box moved or resized"));
    return { ...d, labels: d.labels.map((l) => (l.id === id ? moved : l)) };
  });
}

/** A translated box stays the same size; it is clipped at the edges instead of shrinking. */
function keepInside(next: Box, original: Box, width: number, height: number): Box {
  const w = original[2] - original[0];
  const h = original[3] - original[1];
  const x1 = Math.max(0, Math.min(next[0], width - w));
  const y1 = Math.max(0, Math.min(next[1], height - h));
  return [x1, y1, x1 + w, y1 + h];
}

/** Editable fields only. Verification fields cannot be set through this function. */
export type LabelPatch = Partial<
  Pick<Annotation, "class" | "text" | "nominal" | "upper_tol" | "lower_tol" | "unit" | "notes">
>;

export function updateLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  patch: LabelPatch,
  at: string = new Date().toISOString(),
): Result {
  return updateDrawing(state, drawingId, (d) => {
    const before = d.labels.find((l) => l.id === id);
    if (!before) return d;
    const changed = (Object.keys(patch) as (keyof LabelPatch)[]).some(
      (k) => patch[k] !== before[k],
    );
    if (!changed) return d;
    const edited = reviewed(invalidate({ ...before, ...patch }, at, "Label edited"));
    return { ...d, labels: d.labels.map((l) => (l.id === id ? edited : l)) };
  });
}

export function deleteLabel(state: EditorState, drawingId: string, id: string): Result {
  return updateDrawing(state, drawingId, (d) => ({
    ...d,
    labels: d.labels.filter((l) => l.id !== id),
  }));
}

/** Who is verifying. userId comes from the authenticated session; a typed name alone is not accepted. */
export interface Verifier {
  name: string;
  userId: string | null;
}

/** Records a verification with the user id. Fails when not signed in, or when the drawing or label is invalid. */
export function verifyLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  who: Verifier,
  at: string,
  manifest: ManifestImage[],
): Result {
  if (!who.userId)
    return { ok: false, reason: "Sign in to verify labels. A typed name alone is not accepted." };
  const name = who.name.trim();
  if (!name)
    return {
      ok: false,
      reason: "The signed-in account has no display name for the verification record.",
    };
  const d = state[drawingId];
  if (!d) return { ok: false, reason: `Drawing "${drawingId}" is not open.` };
  const label = d.labels.find((l) => l.id === id);
  if (!label) return { ok: false, reason: "That label no longer exists." };
  const hashProblem = checkHashes({ [drawingId]: d }, manifest);
  if (hashProblem.length > 0)
    return { ok: false, reason: hashProblem[0]?.problem ?? "The drawing check failed." };
  const report = validateAnnotations(
    [{ ...label, verified: true, verified_by: name, verified_at: at }],
    manifest,
  );
  if (!report.valid) return { ok: false, reason: report.errors.map((e) => e.message).join(" ") };
  const event: VerificationEvent = {
    action: "verified",
    by: name,
    user_id: who.userId,
    at,
    reason: null,
  };
  return updateDrawing(state, drawingId, (dd) => ({
    ...dd,
    labels: dd.labels.map((l) =>
      l.id === id
        ? {
            ...l,
            verified: true,
            verified_by: name,
            verified_at: at,
            verified_user_id: who.userId,
            history: [...(l.history ?? []), event],
          }
        : l,
    ),
  }));
}

export function unverifyLabel(
  state: EditorState,
  drawingId: string,
  id: string,
  at: string = new Date().toISOString(),
): Result {
  return updateDrawing(state, drawingId, (d) => ({
    ...d,
    labels: d.labels.map((l) => {
      if (l.id !== id || !l.verified) return l;
      const event: VerificationEvent = {
        action: "unverified",
        by: l.verified_by,
        user_id: l.verified_user_id ?? null,
        at,
        reason: null,
      };
      return {
        ...l,
        verified: false,
        verified_by: null,
        verified_at: null,
        verified_user_id: null,
        history: [...(l.history ?? []), event],
      };
    }),
  }));
}

/** Turns a suggestion into an UNVERIFIED label (origin ai_accepted). It still needs a person to verify it. */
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
      verified_user_id: null,
      notes: `Accepted from AI suggestion (confidence ${s.confidence.toFixed(2)}). Not verified.`,
      origin: "ai_accepted",
      history: [],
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

/** Drawings whose identity does not match the manifest: unknown file, different hash, or different size. */
export function checkHashes(
  state: EditorState,
  manifest: ManifestImage[],
): { drawing_id: string; problem: string }[] {
  const byFile = new Map(manifest.map((m) => [m.file, m]));
  const problems: { drawing_id: string; problem: string }[] = [];
  for (const d of Object.values(state)) {
    const image = byFile.get(d.drawing_id);
    if (!image)
      problems.push({
        drawing_id: d.drawing_id,
        problem: `"${d.drawing_id}" is not in the dataset manifest.`,
      });
    else if (image.sha256 !== d.drawing_sha256)
      problems.push({
        drawing_id: d.drawing_id,
        problem: `"${d.drawing_id}" does not match its recorded SHA-256.`,
      });
    else if (image.width !== d.width || image.height !== d.height)
      problems.push({
        drawing_id: d.drawing_id,
        problem: `"${d.drawing_id}" has a different size from the manifest.`,
      });
  }
  return problems;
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

export type SplitName = "train" | "val" | "test";

export interface SplitRow {
  drawings: number;
  complete: number;
  in_progress: number;
  not_started: number;
  verified_labels: number;
}

/** Per-split counts from the manifest. Drawings never opened count as not started. */
export function splitProgress(
  state: EditorState,
  manifest: ManifestImage[],
): Record<SplitName, SplitRow> {
  const progress = new Map(drawingProgress(state, manifest).map((p) => [p.drawing_id, p]));
  const out: Record<SplitName, SplitRow> = {
    train: { drawings: 0, complete: 0, in_progress: 0, not_started: 0, verified_labels: 0 },
    val: { drawings: 0, complete: 0, in_progress: 0, not_started: 0, verified_labels: 0 },
    test: { drawings: 0, complete: 0, in_progress: 0, not_started: 0, verified_labels: 0 },
  };
  for (const m of manifest) {
    const row = out[m.split];
    row.drawings += 1;
    const p = progress.get(m.file);
    if (!p) {
      row.not_started += 1;
      continue;
    }
    row.verified_labels += p.verified;
    if (p.status === "complete") row.complete += 1;
    else if (p.status === "in_progress") row.in_progress += 1;
    else row.not_started += 1;
  }
  return out;
}

/**
 * The next drawing, in file-name order, after the current one that is not yet complete. Wraps around.
 * Test-split drawings are skipped unless includeTest is set, so development work does not open them.
 */
export function nextIncompleteDrawing(
  state: EditorState,
  manifest: ManifestImage[],
  current: string | null,
  includeTest = false,
): string | null {
  const status = new Map(drawingProgress(state, manifest).map((p) => [p.drawing_id, p.status]));
  const order = manifest
    .filter((m) => includeTest || m.split !== "test")
    .sort((a, b) => a.file.localeCompare(b.file));
  if (order.length === 0) return null;
  const start = current ? order.findIndex((m) => m.file === current) : -1;
  for (let step = 1; step <= order.length; step++) {
    const m = order[(start + step + order.length) % order.length];
    if (m && m.file !== current && status.get(m.file) !== "complete") return m.file;
  }
  return null;
}

export interface DatasetReadiness {
  /** Train and validation drawings with no verified label yet. */
  missing: string[];
  /** Labels with at least one validation error. */
  invalid: { annotation_id: string; drawing_id: string; messages: string[] }[];
  /** Labels flagged as probable duplicates of another label. */
  duplicates: { annotation_id: string; drawing_id: string }[];
  /** Drawings whose identity does not match the manifest. */
  hash_problems: { drawing_id: string; problem: string }[];
}

/** What still needs human work before the dataset can be evaluated. Test drawings are not listed as missing. */
export function datasetReadiness(state: EditorState, manifest: ManifestImage[]): DatasetReadiness {
  const all = Object.values(state).flatMap((d) => d.labels);
  const report = validateAnnotations(all, manifest);
  const invalid = new Map<
    string,
    { annotation_id: string; drawing_id: string; messages: string[] }
  >();
  for (const e of report.errors) {
    const label = all.find((l) => l.id === e.annotation_id);
    const row = invalid.get(e.annotation_id) ?? {
      annotation_id: e.annotation_id,
      drawing_id: label?.drawing_id ?? "",
      messages: [],
    };
    row.messages.push(e.message);
    invalid.set(e.annotation_id, row);
  }
  const progress = new Map(drawingProgress(state, manifest).map((p) => [p.drawing_id, p]));
  const missing = manifest
    .filter((m) => m.split !== "test" && (progress.get(m.file)?.verified ?? 0) === 0)
    .map((m) => m.file)
    .sort();
  const duplicates = report.warnings
    .filter((w) => w.code === "duplicate")
    .map((w) => ({
      annotation_id: w.annotation_id,
      drawing_id: all.find((l) => l.id === w.annotation_id)?.drawing_id ?? "",
    }));
  return {
    missing,
    invalid: [...invalid.values()],
    duplicates,
    hash_problems: checkHashes(state, manifest),
  };
}

/**
 * Verified labels for evaluation and YOLO. Refused when a drawing fails its hash check, or when a verified
 * label is invalid. Unverified work in progress never blocks the export of verified labels.
 */
export function exportVerified(
  state: EditorState,
  manifest: ManifestImage[],
): { ok: true; annotations: Annotation[] } | { ok: false; reasons: string[] } {
  const hashes = checkHashes(state, manifest);
  if (hashes.length > 0) return { ok: false, reasons: hashes.map((h) => h.problem) };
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
 * Loads a saved draft. Every drawing must exist in the manifest with the same SHA-256 and size, so a draft
 * cannot attach to a different file. Labels load as saved; nothing is changed, and history is kept.
 */
export function fromDraft(json: unknown, manifest: ManifestImage[]): Result {
  if (!json || typeof json !== "object" || (json as { format?: unknown }).format !== DRAFT_FORMAT)
    return { ok: false, reason: "This is not a PIVOT annotation draft." };
  const doc = json as DraftDocument;
  if (doc.version !== 1 || !Array.isArray(doc.drawings))
    return { ok: false, reason: "Unsupported draft version." };
  const state: EditorState = {};
  for (const d of doc.drawings) state[d.drawing_id] = d;
  const problems = checkHashes(state, manifest);
  if (problems.length > 0) return { ok: false, reason: problems.map((p) => p.problem).join(" ") };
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
