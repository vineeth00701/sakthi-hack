// Split-aware evaluation over verified annotations only.
// A prediction matches a truth item only when drawing, class, exact text and IoU agree. Each truth item
// matches at most one prediction, and higher-confidence predictions are matched first.
// The test split is locked: it is scored only when the caller passes final: true.
import { ANNOTATION_CLASSES, type Annotation, type ManifestImage } from "./annotations";
import { scoreText, type TextScore } from "./evaluation";
import type { Box } from "./types";

export type Split = "train" | "val" | "test";

export interface Prediction {
  drawing_id: string;
  class: string;
  text: string;
  bbox: Box;
  confidence: number;
}

export interface Counts {
  truth: number;
  predictions: number;
  true_positives: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
}

export interface ClassScore extends Counts {
  class: string;
}

export interface ErrorRow {
  drawing_id: string;
  kind: "false_positive" | "false_negative";
  class: string;
  text: string;
  bbox: Box;
}

export interface SplitReport {
  split: Split;
  drawings: number;
  /** False for the locked test split unless final evaluation was requested. */
  scored: boolean;
  overall: Counts | null;
  per_class: ClassScore[];
  text: TextScore | null;
  errors: ErrorRow[];
}

export interface EvalReport {
  schema_version: 1;
  note: string;
  iou_threshold: number;
  final_test_evaluated: boolean;
  verified_annotations: number;
  splits: SplitReport[];
  /** Plain-language reasons that a number is missing or limited. */
  blockers: string[];
}

export interface EvalInput {
  annotations: Annotation[];
  predictions: Prediction[];
  manifest: ManifestImage[];
  iouThreshold?: number;
  /** Must be true to score the test split. Use only for the one final evaluation. */
  final?: boolean;
}

export function iouOf(a: Box, b: Box): number {
  const inter =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  if (inter === 0) return 0;
  const area = (x: Box) => Math.max(0, x[2] - x[0]) * Math.max(0, x[3] - x[1]);
  return inter / Math.max(area(a) + area(b) - inter, 1e-9);
}

const ratio = (n: number, d: number): number | null => (d === 0 ? null : n / d);

function counts(truthCount: number, predCount: number, tp: number): Counts {
  const precision = ratio(tp, predCount);
  const recall = ratio(tp, truthCount);
  const f1 = precision === null || recall === null || precision + recall === 0 ? null : (2 * precision * recall) / (precision + recall);
  return { truth: truthCount, predictions: predCount, true_positives: tp, precision, recall, f1 };
}

/** Greedy one-to-one matching. Returns matched pairs as indices into truth and predictions. */
export function matchPredictions(
  truth: Annotation[],
  preds: Prediction[],
  iou: number,
): { pairs: [number, number][]; unmatchedTruth: number[]; unmatchedPreds: number[] } {
  const used = new Set<number>();
  const pairs: [number, number][] = [];
  const order = preds.map((_, i) => i).sort((a, b) => (preds[b]?.confidence ?? 0) - (preds[a]?.confidence ?? 0) || a - b);
  for (const pi of order) {
    const p = preds[pi];
    if (!p) continue;
    let best = -1;
    let bestIou = 0;
    truth.forEach((t, ti) => {
      if (used.has(ti) || t.drawing_id !== p.drawing_id || t.class !== p.class || t.text !== p.text) return;
      const overlap = iouOf(t.bbox, p.bbox);
      if (overlap >= iou && overlap > bestIou) {
        best = ti;
        bestIou = overlap;
      }
    });
    if (best >= 0) {
      used.add(best);
      pairs.push([best, pi]);
    }
  }
  const matchedPreds = new Set(pairs.map((x) => x[1]));
  return {
    pairs,
    unmatchedTruth: truth.map((_, i) => i).filter((i) => !used.has(i)),
    unmatchedPreds: preds.map((_, i) => i).filter((i) => !matchedPreds.has(i)),
  };
}

/** Scores one split. Only verified annotations count as ground truth. */
function scoreSplit(split: Split, input: EvalInput, iou: number): SplitReport {
  const files = new Set(input.manifest.filter((m) => m.split === split).map((m) => m.file));
  const truth = input.annotations.filter((a) => a.verified && files.has(a.drawing_id));
  const preds = input.predictions.filter((p) => files.has(p.drawing_id));

  const m = matchPredictions(truth, preds, iou);
  const overall = counts(truth.length, preds.length, m.pairs.length);

  const per_class: ClassScore[] = [];
  for (const c of ANNOTATION_CLASSES) {
    const t = truth.filter((x) => x.class === c).length;
    const p = preds.filter((x) => x.class === c).length;
    const tp = m.pairs.filter(([ti]) => truth[ti]?.class === c).length;
    if (t === 0 && p === 0) continue;
    per_class.push({ class: c, ...counts(t, p, tp) });
  }

  const errors: ErrorRow[] = [
    ...m.unmatchedPreds.map((pi): ErrorRow => {
      const p = preds[pi] as Prediction;
      return { drawing_id: p.drawing_id, kind: "false_positive", class: p.class, text: p.text, bbox: p.bbox };
    }),
    ...m.unmatchedTruth.map((ti): ErrorRow => {
      const t = truth[ti] as Annotation;
      return { drawing_id: t.drawing_id, kind: "false_negative", class: t.class, text: t.text, bbox: t.bbox };
    }),
  ];

  // Text accuracy uses only pairs matched on drawing, class and box, so it measures the reading, not detection.
  const textPairs = m.pairs.map(([ti, pi]) => ({ truth: truth[ti]?.text ?? "", predicted: preds[pi]?.text ?? "" }));

  return { split, drawings: files.size, scored: true, overall, per_class, text: scoreText(textPairs), errors };
}

/**
 * Evaluates train and val. The test split is reported as not scored unless final is true.
 * Tuning should use val only; train and val numbers are not the final accuracy report.
 */
export function evaluateSplits(input: EvalInput): EvalReport {
  const iou = input.iouThreshold ?? 0.5;
  const verified = input.annotations.filter((a) => a.verified).length;
  const blockers: string[] = [];

  const splits: SplitReport[] = [scoreSplit("train", input, iou), scoreSplit("val", input, iou)];
  if (input.final) {
    splits.push(scoreSplit("test", input, iou));
  } else {
    splits.push({
      split: "test",
      drawings: input.manifest.filter((m) => m.split === "test").length,
      scored: false,
      overall: null,
      per_class: [],
      text: null,
      errors: [],
    });
    blockers.push("The test split is locked and was not scored. It is scored only with final: true, once, for the final report.");
  }

  if (verified === 0) blockers.push("No verified annotations exist, so no accuracy can be measured.");
  for (const s of splits) {
    if (s.scored && s.overall && s.overall.truth === 0 && verified > 0)
      blockers.push(`No verified annotations in the ${s.split} split yet.`);
  }
  blockers.push("mAP is not computed. Predictions carry one confidence per box, so no precision-recall curve is defined yet.");

  return {
    schema_version: 1,
    note: "Scores use verified annotations only. Unverified and AI-generated labels are never counted as ground truth.",
    iou_threshold: iou,
    final_test_evaluated: Boolean(input.final),
    verified_annotations: verified,
    splits,
    blockers,
  };
}

const fmt = (v: number | null) => (v === null ? "" : v.toFixed(4));

/** CSV with an ALL row and one row per class, for each scored split. */
export function reportToCsv(report: EvalReport): string {
  const rows = ["split,class,truth,predictions,true_positives,precision,recall,f1"];
  for (const s of report.splits) {
    if (!s.scored || !s.overall) continue;
    const o = s.overall;
    rows.push([s.split, "ALL", o.truth, o.predictions, o.true_positives, fmt(o.precision), fmt(o.recall), fmt(o.f1)].join(","));
    for (const c of s.per_class)
      rows.push([s.split, c.class, c.truth, c.predictions, c.true_positives, fmt(c.precision), fmt(c.recall), fmt(c.f1)].join(","));
  }
  return rows.join("\n") + "\n";
}
