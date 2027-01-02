// Object-detection metrics: one-to-one matching, precision-recall curves, all-point interpolated AP,
// AP50 and AP50–95 (COCO thresholds 0.50:0.05:0.95). Boxes and classes only; text is not used here.
//
// Definitions (see docs/MODEL_EVALUATION.md):
// - A prediction is a true positive at IoU threshold t if it is the highest-confidence prediction that
//   overlaps an unmatched truth box of the same class on the same drawing with IoU >= t.
//   Predictions are visited in descending confidence, so each truth box is matched at most once.
// - Precision and recall are cumulative over that ranking. AP is the area under the precision envelope
//   (monotone non-increasing precision), integrated over recall: the all-point method.
// - Classes with no verified truth have no defined AP and are excluded from the mean. A class with truth
//   and no predictions has AP 0.
import type { Box } from "./types";

export interface DetTruth {
  id: string;
  drawing_id: string;
  class: string;
  bbox: Box;
}

export interface DetPred {
  id: string;
  drawing_id: string;
  class: string;
  bbox: Box;
  confidence: number;
}

export const IOU_50 = 0.5;
/** 0.50, 0.55, …, 0.95 — integer arithmetic avoids float drift in the thresholds. */
export const COCO_IOU_THRESHOLDS = Array.from({ length: 10 }, (_, i) => (50 + 5 * i) / 100);

export function boxIou(a: Box, b: Box): number {
  const inter =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  if (inter === 0) return 0;
  const area = (x: Box) => Math.max(0, x[2] - x[0]) * Math.max(0, x[3] - x[1]);
  return inter / (area(a) + area(b) - inter);
}

export interface CurvePoint {
  confidence: number;
  precision: number;
  recall: number;
}

export interface ClassMatch {
  /** Index into the predictions array passed in, or -1 for a missed truth box. */
  truthToPred: Map<number, number>;
  /** Per prediction (same order as the input): true when it matched a truth box. */
  predMatched: boolean[];
  /** Precision-recall points in descending confidence order. */
  curve: CurvePoint[];
  numTruth: number;
}

/**
 * One-to-one greedy matching for one class at one IoU threshold, with the cumulative curve.
 * Predictions of other classes are ignored. Returns the full curve so that AP and operating points
 * can both be read from one pass.
 */
export function matchClass(
  truth: DetTruth[],
  preds: DetPred[],
  cls: string,
  iouThreshold: number,
): ClassMatch {
  const t = truth.filter((x) => x.class === cls);
  const order = preds
    .map((p, index) => ({ p, index }))
    .filter((x) => x.p.class === cls)
    .sort((a, b) => b.p.confidence - a.p.confidence || a.index - b.index);

  const used = new Set<number>();
  const truthToPred = new Map<number, number>();
  const predMatched = preds.map(() => false);
  const curve: CurvePoint[] = [];
  let tp = 0;
  let fp = 0;

  for (const { p, index } of order) {
    let best = -1;
    let bestIou = 0;
    t.forEach((g, gi) => {
      if (used.has(gi) || g.drawing_id !== p.drawing_id) return;
      const overlap = boxIou(g.bbox, p.bbox);
      if (overlap >= iouThreshold && overlap > bestIou) {
        best = gi;
        bestIou = overlap;
      }
    });
    if (best >= 0) {
      used.add(best);
      truthToPred.set(best, index);
      predMatched[index] = true;
      tp += 1;
    } else {
      fp += 1;
    }
    curve.push({
      confidence: p.confidence,
      precision: tp / (tp + fp),
      recall: t.length === 0 ? 0 : tp / t.length,
    });
  }
  return { truthToPred, predMatched, curve, numTruth: t.length };
}

/**
 * All-point interpolated average precision from a precision-recall curve.
 * Returns null when there is no ground truth, because AP is then undefined.
 */
export function averagePrecision(curve: CurvePoint[], numTruth: number): number | null {
  if (numTruth === 0) return null;
  // Recall points are non-decreasing along the curve; precision envelope is taken from the right.
  const recalls = [0, ...curve.map((c) => c.recall), 1];
  const precisions = [0, ...curve.map((c) => c.precision), 0];
  for (let i = precisions.length - 2; i >= 0; i--) {
    precisions[i] = Math.max(precisions[i] ?? 0, precisions[i + 1] ?? 0);
  }
  let ap = 0;
  for (let i = 1; i < recalls.length; i++) {
    const dr = (recalls[i] ?? 0) - (recalls[i - 1] ?? 0);
    if (dr > 0) ap += dr * (precisions[i] ?? 0);
  }
  return ap;
}

export interface ClassResult {
  class: string;
  numTruth: number;
  numPredictions: number;
  ap50: number | null;
  ap50_95: number | null;
  /** Precision-recall curve at IoU 0.5 (the curve a confidence sweep produces). */
  curve50: CurvePoint[];
}

export interface DetectionResult {
  classes: ClassResult[];
  /** Mean over classes that have ground truth. Null when no class has ground truth. */
  map50: number | null;
  map50_95: number | null;
  /** Classes excluded from the mean because they have no verified truth. */
  classesWithoutTruth: string[];
  /** Precision and recall at a fixed confidence threshold, IoU 0.5, all classes pooled. */
  operatingPoint: {
    confidenceThreshold: number;
    precision: number | null;
    recall: number | null;
    truePositives: number;
    falsePositives: number;
    falseNegatives: number;
  };
  /** Detection-level errors at IoU 0.5. */
  falsePositives: DetPred[];
  falseNegatives: DetTruth[];
}

const mean = (xs: number[]): number | null =>
  xs.length === 0 ? null : xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * Full detection evaluation over one set of drawings. Predictions below the confidence threshold are
 * still used for AP (AP uses the whole ranking); the operating point filters by threshold.
 */
export function evaluateDetection(
  truth: DetTruth[],
  preds: DetPred[],
  opts: { operatingConfidence?: number | undefined } = {},
): DetectionResult {
  const classNames = [
    ...new Set([...truth.map((t) => t.class), ...preds.map((p) => p.class)]),
  ].sort();
  const classes: ClassResult[] = [];
  const falsePositives: DetPred[] = [];
  const falseNegatives: DetTruth[] = [];
  const classesWithoutTruth: string[] = [];

  // Per-class results. AP50 and AP50–95 come from the same matcher at each threshold.
  for (const cls of classNames) {
    const at50 = matchClass(truth, preds, cls, IOU_50);
    const apByThreshold = COCO_IOU_THRESHOLDS.map((thr) =>
      averagePrecision(matchClass(truth, preds, cls, thr).curve, at50.numTruth),
    );
    const ap50 = averagePrecision(at50.curve, at50.numTruth);
    const valid = apByThreshold.filter((x): x is number => x !== null);
    const ap50_95 = at50.numTruth === 0 ? null : mean(valid);
    if (at50.numTruth === 0) classesWithoutTruth.push(cls);
    classes.push({
      class: cls,
      numTruth: at50.numTruth,
      numPredictions: preds.filter((p) => p.class === cls).length,
      ap50,
      ap50_95,
      curve50: at50.curve,
    });

    preds.forEach((p, i) => {
      if (p.class === cls && !at50.predMatched[i]) falsePositives.push(p);
    });
    // Indices in matchClass refer to the class-filtered truth list, in the same order.
    const matchedTruth = new Set(at50.truthToPred.keys());
    let k = 0;
    truth.forEach((g) => {
      if (g.class !== cls) return;
      if (!matchedTruth.has(k)) falseNegatives.push(g);
      k += 1;
    });
  }

  const withTruth = classes.filter((c) => c.numTruth > 0);
  const map50 = mean(withTruth.map((c) => c.ap50).filter((x): x is number => x !== null));
  const map50_95 = mean(withTruth.map((c) => c.ap50_95).filter((x): x is number => x !== null));

  // Operating point: a real sweep point, computed from predictions at or above the threshold.
  const thr = opts.operatingConfidence ?? 0.25;
  const atThr = preds.filter((p) => p.confidence >= thr);
  let tp = 0;
  for (const cls of classNames) {
    const m = matchClass(truth, atThr, cls, IOU_50);
    tp += m.truthToPred.size;
  }
  const fp = atThr.length - tp;
  const fn = truth.length - tp;
  const precision = atThr.length === 0 ? null : tp / atThr.length;
  const recall = truth.length === 0 ? null : tp / truth.length;

  return {
    classes,
    map50,
    map50_95,
    classesWithoutTruth,
    operatingPoint: {
      confidenceThreshold: thr,
      precision,
      recall,
      truePositives: tp,
      falsePositives: fp,
      falseNegatives: fn,
    },
    falsePositives,
    falseNegatives,
  };
}
