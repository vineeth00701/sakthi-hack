// Split-aware evaluation over verified annotations only. Four separate layers are reported:
//   1. detection   — class and box (IoU), text ignored. AP50, AP50–95, PR curves, per-class AP.
//   2. ocr         — exact text and CER/WER, measured on boxes that the detection layer matched.
//   3. extraction  — nominal value, tolerances and unit, measured on the same matched boxes.
//   4. end_to_end  — class, box, text and extracted values all correct, one-to-one. The strict inspection measure.
// The test split is scored only when final is true. Train and val are for development.
import { ANNOTATION_CLASSES, type Annotation, type ManifestImage } from "./annotations";
import { scoreText, type TextScore } from "./evaluation";
import {
  boxIou,
  evaluateDetection,
  IOU_50,
  matchClass,
  type DetectionResult,
  type DetPred,
  type DetTruth,
} from "./detection-eval";
import type { Box } from "./types";

export type Split = "train" | "val" | "test";

/** A model prediction. Extraction fields are optional; a missing field is a wrong value where the truth has one. */
export interface Prediction {
  drawing_id: string;
  class: string;
  text: string;
  bbox: Box;
  confidence: number;
  nominal?: number | null;
  upper_tol?: number | null;
  lower_tol?: number | null;
  unit?: string | null;
}

export interface EvalSettings {
  iou_threshold: 0.5;
  operating_confidence: number;
  coco_thresholds: "0.50:0.05:0.95";
  ap_method: "all-point interpolation";
  test_split_scored: boolean;
}

export interface ExtractionField {
  field: "nominal" | "upper_tol" | "lower_tol" | "unit";
  compared: number;
  correct: number;
  accuracy: number | null;
}

export interface EndToEnd {
  truth: number;
  predictions: number;
  true_positives: number;
  precision: number | null;
  recall: number | null;
  f1: number | null;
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
  scored: boolean;
  verified_truth: number;
  detection: DetectionResult | null;
  ocr: (TextScore & { exact_match_rate: number | null; boxes_matched: number }) | null;
  extraction: ExtractionField[] | null;
  end_to_end: EndToEnd | null;
  errors: ErrorRow[];
}

export interface EvalReport {
  schema_version: 2;
  note: string;
  settings: EvalSettings;
  verified_annotations: number;
  splits: SplitReport[];
  blockers: string[];
}

export interface EvalInput {
  annotations: Annotation[];
  predictions: Prediction[];
  manifest: ManifestImage[];
  operatingConfidence?: number;
  /** Must be true to score the test split. Use only for the one final evaluation. */
  final?: boolean;
}

const sameNumber = (a: number | null | undefined, b: number | null | undefined) => {
  if (a === null || a === undefined || b === null || b === undefined) return a === b;
  return Math.abs(a - b) < 1e-9;
};

/** Which extraction fields the truth defines. A null truth field is not compared. */
const FIELDS = ["nominal", "upper_tol", "lower_tol", "unit"] as const;

function fieldMatches(
  truth: Annotation,
  pred: Prediction,
  field: (typeof FIELDS)[number],
): boolean {
  if (field === "unit") return (pred.unit ?? null) === truth.unit;
  return sameNumber(pred[field] ?? null, truth[field]);
}

/** Detection-level pairs: for each truth annotation matched at IoU 0.5 with the same class, its prediction. */
function detectionPairs(
  truth: Annotation[],
  preds: Prediction[],
): { t: Annotation; p: Prediction }[] {
  const toDet = (a: Annotation): DetTruth => ({
    id: a.id,
    drawing_id: a.drawing_id,
    class: a.class,
    bbox: a.bbox,
  });
  const detTruth = truth.map(toDet);
  const detPreds: DetPred[] = preds.map((p, i) => ({
    id: `p${i}`,
    drawing_id: p.drawing_id,
    class: p.class,
    bbox: p.bbox,
    confidence: p.confidence,
  }));
  const pairs: { t: Annotation; p: Prediction }[] = [];
  for (const cls of ANNOTATION_CLASSES) {
    const tClass = truth.filter((a) => a.class === cls);
    if (tClass.length === 0) continue;
    const m = matchClass(detTruth, detPreds, cls, IOU_50);
    for (const [ti, pi] of m.truthToPred) {
      const t = tClass[ti];
      const p = preds[pi];
      if (t && p) pairs.push({ t, p });
    }
  }
  return pairs;
}

/**
 * End-to-end: one-to-one greedy match where class, box overlap, exact text and every extraction field
 * the truth defines must all agree. Higher-confidence predictions are matched first.
 */
function endToEnd(truth: Annotation[], preds: Prediction[]): EndToEnd {
  const used = new Set<number>();
  let tp = 0;
  const order = preds
    .map((_, i) => i)
    .sort((a, b) => (preds[b]?.confidence ?? 0) - (preds[a]?.confidence ?? 0) || a - b);
  for (const pi of order) {
    const p = preds[pi];
    if (!p) continue;
    let best = -1;
    let bestIou = 0;
    truth.forEach((t, ti) => {
      if (used.has(ti) || t.drawing_id !== p.drawing_id || t.class !== p.class || t.text !== p.text)
        return;
      if (!FIELDS.every((f) => (t[f] === null ? true : fieldMatches(t, p, f)))) return;
      const overlap = boxIou(t.bbox, p.bbox);
      if (overlap >= IOU_50 && overlap > bestIou) {
        best = ti;
        bestIou = overlap;
      }
    });
    if (best >= 0) {
      used.add(best);
      tp += 1;
    }
  }
  const precision = preds.length === 0 ? null : tp / preds.length;
  const recall = truth.length === 0 ? null : tp / truth.length;
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);
  return {
    truth: truth.length,
    predictions: preds.length,
    true_positives: tp,
    precision,
    recall,
    f1,
  };
}

function scoreSplit(split: Split, input: EvalInput): SplitReport {
  const files = new Set(input.manifest.filter((m) => m.split === split).map((m) => m.file));
  const truth = input.annotations.filter((a) => a.verified && files.has(a.drawing_id));
  const preds = input.predictions.filter((p) => files.has(p.drawing_id));

  const detTruth: DetTruth[] = truth.map((a) => ({
    id: a.id,
    drawing_id: a.drawing_id,
    class: a.class,
    bbox: a.bbox,
  }));
  const detPreds: DetPred[] = preds.map((p, i) => ({
    id: `p${i}`,
    drawing_id: p.drawing_id,
    class: p.class,
    bbox: p.bbox,
    confidence: p.confidence,
  }));
  const detection = evaluateDetection(detTruth, detPreds, {
    operatingConfidence: input.operatingConfidence,
  });

  const pairs = detectionPairs(truth, preds);
  const ocrScore = scoreText(pairs.map(({ t, p }) => ({ truth: t.text, predicted: p.text })));
  const exact = pairs.filter(({ t, p }) => t.text === p.text).length;
  const ocr = ocrScore
    ? {
        ...ocrScore,
        exact_match_rate: pairs.length === 0 ? null : exact / pairs.length,
        boxes_matched: pairs.length,
      }
    : null;

  const extraction: ExtractionField[] | null =
    pairs.length === 0 && truth.length === 0
      ? null
      : FIELDS.map((field) => {
          let compared = 0;
          let correct = 0;
          for (const { t, p } of pairs) {
            if (t[field] === null) continue;
            compared += 1;
            if (fieldMatches(t, p, field)) correct += 1;
          }
          return { field, compared, correct, accuracy: compared === 0 ? null : correct / compared };
        });

  const errors: ErrorRow[] = [
    ...detection.falsePositives.map((d): ErrorRow => {
      const p = preds[Number(d.id.slice(1))] as Prediction;
      return {
        drawing_id: p.drawing_id,
        kind: "false_positive",
        class: p.class,
        text: p.text,
        bbox: p.bbox,
      };
    }),
    ...detection.falseNegatives.map((d): ErrorRow => {
      const t = truth.find((a) => a.id === d.id) as Annotation;
      return {
        drawing_id: t.drawing_id,
        kind: "false_negative",
        class: t.class,
        text: t.text,
        bbox: t.bbox,
      };
    }),
  ];

  return {
    split,
    drawings: files.size,
    scored: true,
    verified_truth: truth.length,
    detection,
    ocr,
    extraction,
    end_to_end: endToEnd(truth, preds),
    errors,
  };
}

/**
 * Scores train and val. The test split is reported as not scored unless final is true.
 * Use val for model selection; report test only once, from the final run.
 */
export function evaluateSplits(input: EvalInput): EvalReport {
  const verified = input.annotations.filter((a) => a.verified).length;
  const blockers: string[] = [];
  const splits: SplitReport[] = [scoreSplit("train", input), scoreSplit("val", input)];

  if (input.final) {
    splits.push(scoreSplit("test", input));
  } else {
    splits.push({
      split: "test",
      drawings: input.manifest.filter((m) => m.split === "test").length,
      scored: false,
      verified_truth: 0,
      detection: null,
      ocr: null,
      extraction: null,
      end_to_end: null,
      errors: [],
    });
    blockers.push(
      "The test split is locked and was not scored. It is scored only with final: true, once, for the final report.",
    );
  }

  if (verified === 0)
    blockers.push("No verified annotations exist, so no accuracy can be measured.");
  for (const s of splits) {
    if (s.scored && s.verified_truth === 0 && verified > 0)
      blockers.push(`No verified annotations in the ${s.split} split yet.`);
  }
  if (input.predictions.length === 0 && verified > 0)
    blockers.push("No predictions were supplied, so model metrics cannot be computed.");

  return {
    schema_version: 2,
    note: "Scores use verified annotations only. Unverified and AI-generated labels are never counted as ground truth.",
    settings: {
      iou_threshold: 0.5,
      operating_confidence: input.operatingConfidence ?? 0.25,
      coco_thresholds: "0.50:0.05:0.95",
      ap_method: "all-point interpolation",
      test_split_scored: Boolean(input.final),
    },
    verified_annotations: verified,
    splits,
    blockers,
  };
}

const fmt = (v: number | null | undefined) => (v === null || v === undefined ? "" : v.toFixed(4));

/** CSV of detection per class (AP) and end-to-end totals, one row per scored split. */
export function reportToCsv(report: EvalReport): string {
  const rows = ["split,layer,class,truth,predictions,ap50,ap50_95,precision,recall,f1"];
  for (const s of report.splits) {
    if (!s.scored || !s.detection) continue;
    rows.push(
      [
        s.split,
        "detection",
        "ALL",
        "",
        "",
        fmt(s.detection.map50),
        fmt(s.detection.map50_95),
        "",
        "",
        "",
      ].join(","),
    );
    for (const c of s.detection.classes)
      rows.push(
        [
          s.split,
          "detection",
          c.class,
          c.numTruth,
          c.numPredictions,
          fmt(c.ap50),
          fmt(c.ap50_95),
          "",
          "",
          "",
        ].join(","),
      );
    const e = s.end_to_end;
    if (e)
      rows.push(
        [
          s.split,
          "end_to_end",
          "ALL",
          e.truth,
          e.predictions,
          "",
          "",
          fmt(e.precision),
          fmt(e.recall),
          fmt(e.f1),
        ].join(","),
      );
  }
  return rows.join("\n") + "\n";
}
