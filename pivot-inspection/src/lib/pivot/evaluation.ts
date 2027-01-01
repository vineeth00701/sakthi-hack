// Evaluation harness: compares the app's predictions with verified ground truth.
// It measures only what it is given. With no verified labels it reports nothing as a score,
// and a metric with no data is null, never 0 or 100.
import { z } from "zod";

import type { Box, Detection } from "./types";

/** One human-verified callout. Unverified labels are rejected by loadGroundTruth. */
export interface GroundTruthItem {
  drawing: string;
  /** Kind of callout, as the app classifies it (for example LinearDimensioning, Diameter, GD&T). */
  type: string;
  /** The exact text printed on the drawing. */
  text: string;
  /** Pixel box of the callout text on the original drawing. */
  bbox: Box;
}

const groundTruthSchema = z.object({
  drawing: z.string().min(1),
  type: z.string().min(1),
  text: z.string().min(1),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  verified: z.literal(true, { message: "Ground truth must be human-verified (verified: true)." }),
});

/** Parses a ground-truth file. Any entry that is not explicitly verified makes the whole file invalid. */
export function loadGroundTruth(json: unknown): GroundTruthItem[] {
  const parsed = z.array(groundTruthSchema).parse(json);
  return parsed.map((row) => ({
    drawing: row.drawing,
    type: row.type,
    text: row.text,
    bbox: row.bbox,
  }));
}

export interface DetectionScore {
  /** Null when there are no predictions (precision is undefined). */
  precision: number | null;
  /** Null when there is no ground truth (recall is undefined). */
  recall: number | null;
  f1: number | null;
  truePositives: number;
  falsePositives: number;
  falseNegatives: number;
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);

function iou(a: Box, b: Box): number {
  const inter =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  if (inter === 0) return 0;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  return inter / Math.max(areaA + areaB - inter, 1);
}

/**
 * Scores detections against ground truth for one drawing. A prediction matches a ground-truth
 * item when their boxes overlap at least `iouThreshold` and the text is identical. Each
 * ground-truth item matches at most one prediction; higher-confidence predictions are matched first.
 */
export function scoreDetections(
  truth: GroundTruthItem[],
  predictions: Detection[],
  iouThreshold = 0.5,
): DetectionScore {
  const used = new Set<number>();
  let truePositives = 0;
  const ordered = predictions
    .map((p, index) => ({ p, index }))
    .sort((a, b) => b.p.confidence - a.p.confidence || a.index - b.index);
  for (const { p } of ordered) {
    let best = -1;
    let bestIou = 0;
    truth.forEach((t, i) => {
      if (used.has(i) || t.text !== p.value) return;
      const overlap = iou(t.bbox, p.bbox);
      if (overlap >= iouThreshold && overlap > bestIou) {
        best = i;
        bestIou = overlap;
      }
    });
    if (best >= 0) {
      used.add(best);
      truePositives += 1;
    }
  }
  const falsePositives = predictions.length - truePositives;
  const falseNegatives = truth.length - truePositives;
  const precision = ratio(truePositives, predictions.length);
  const recall = ratio(truePositives, truth.length);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : (2 * precision * recall) / (precision + recall);
  return { precision, recall, f1, truePositives, falsePositives, falseNegatives };
}

/** Levenshtein distance between two sequences of tokens (characters or words). */
export function sequenceDistance<T>(a: readonly T[], b: readonly T[]): number {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const curr = [i];
    for (let j = 1; j <= b.length; j++) {
      curr.push(
        Math.min(
          (curr[j - 1] ?? 0) + 1,
          (prev[j] ?? 0) + 1,
          (prev[j - 1] ?? 0) + (a[i - 1] === b[j - 1] ? 0 : 1),
        ),
      );
    }
    prev = curr;
  }
  return prev[b.length] ?? 0;
}

/** Character edit distance between two strings (Unicode-aware). */
export const editDistance = (a: string, b: string) => sequenceDistance([...a], [...b]);

export interface TextScore {
  /** Total edits divided by total ground-truth characters. Null when there is no ground truth. */
  cer: number | null;
  /** Total word edits divided by total ground-truth words. Null when there are no words. */
  wer: number | null;
  exactMatch: number | null;
  pairs: number;
}

/** Compares the text of matched pairs: predicted text against verified text. */
export function scoreText(pairs: { truth: string; predicted: string }[]): TextScore {
  let charEdits = 0;
  let charTotal = 0;
  let wordEdits = 0;
  let wordTotal = 0;
  let exact = 0;
  for (const { truth, predicted } of pairs) {
    charEdits += editDistance(truth, predicted);
    charTotal += [...truth].length;
    const gtWords = truth.split(/\s+/).filter(Boolean);
    const prWords = predicted.split(/\s+/).filter(Boolean);
    wordEdits += sequenceDistance(gtWords, prWords);
    wordTotal += gtWords.length;
    if (truth === predicted) exact += 1;
  }
  return {
    cer: ratio(charEdits, charTotal),
    wer: ratio(wordEdits, wordTotal),
    exactMatch: ratio(exact, pairs.length),
    pairs: pairs.length,
  };
}
