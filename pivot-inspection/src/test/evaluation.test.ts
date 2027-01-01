import { describe, expect, it } from "vitest";

import {
  editDistance,
  loadGroundTruth,
  scoreDetections,
  scoreText,
  type GroundTruthItem,
} from "@/lib/pivot/evaluation";
import type { Detection } from "@/lib/pivot/types";

// Synthetic fixtures test the harness itself. They are not measurements of the model.
const truth: GroundTruthItem[] = [
  { drawing: "d.pdf", type: "Diameter", text: "Ø10 H7", bbox: [100, 100, 160, 120] },
  { drawing: "d.pdf", type: "LinearDimensioning", text: "50 ±0.1", bbox: [300, 300, 360, 320] },
];

const det = (
  value: string,
  bbox: [number, number, number, number],
  confidence = 0.9,
): Detection => ({
  type: "Diameter",
  value,
  confidence,
  bbox,
  source: "ai",
});

describe("loadGroundTruth", () => {
  const row = { drawing: "d.pdf", type: "Diameter", text: "Ø10", bbox: [1, 2, 3, 4] };

  it("accepts entries that are explicitly verified and drops the flag", () => {
    const items = loadGroundTruth([{ ...row, verified: true }]);
    expect(items).toEqual([row]);
  });

  it("rejects an entry marked unverified, so OCR output cannot count as ground truth", () => {
    expect(() => loadGroundTruth([{ ...row, verified: false }])).toThrow();
  });

  it("rejects an entry with no verified flag at all", () => {
    expect(() => loadGroundTruth([row])).toThrow();
  });

  it("rejects the whole file if one entry is unverified", () => {
    expect(() =>
      loadGroundTruth([
        { ...row, verified: true },
        { ...row, verified: false },
      ]),
    ).toThrow();
  });
});

describe("scoreDetections", () => {
  it("scores a perfect match as 1 on every measure", () => {
    const s = scoreDetections(truth, [
      det("Ø10 H7", [100, 100, 160, 120]),
      det("50 ±0.1", [300, 300, 360, 320]),
    ]);
    expect(s).toMatchObject({
      precision: 1,
      recall: 1,
      f1: 1,
      truePositives: 2,
      falsePositives: 0,
      falseNegatives: 0,
    });
  });

  it("counts a wrong prediction as a false positive and a missed item as a false negative", () => {
    const s = scoreDetections(truth, [
      det("Ø10 H7", [100, 100, 160, 120]),
      det("99", [600, 600, 650, 620]),
    ]);
    expect(s).toMatchObject({
      truePositives: 1,
      falsePositives: 1,
      falseNegatives: 1,
      precision: 0.5,
      recall: 0.5,
    });
  });

  it("does not match when the text differs, even at the same place", () => {
    const s = scoreDetections(truth, [det("Ø10 H8", [100, 100, 160, 120])]);
    expect(s.truePositives).toBe(0);
  });

  it("does not match when the boxes overlap less than the threshold", () => {
    const s = scoreDetections(truth, [det("Ø10 H7", [150, 100, 220, 120])], 0.5);
    expect(s.truePositives).toBe(0);
  });

  it("matches each ground-truth item only once", () => {
    const s = scoreDetections(truth, [
      det("Ø10 H7", [100, 100, 160, 120], 0.9),
      det("Ø10 H7", [101, 100, 161, 120], 0.8),
    ]);
    expect(s).toMatchObject({ truePositives: 1, falsePositives: 1 });
  });

  it("reports precision as null when there are no predictions, not 0", () => {
    const s = scoreDetections(truth, []);
    expect(s.precision).toBeNull();
    expect(s.recall).toBe(0);
    expect(s.f1).toBeNull();
  });

  it("reports recall as null when there is no ground truth, not 100", () => {
    const s = scoreDetections([], [det("Ø10 H7", [100, 100, 160, 120])]);
    expect(s.recall).toBeNull();
    expect(s.precision).toBe(0);
  });
});

describe("text scoring", () => {
  it("edit distance counts characters, and handles Unicode diameter signs", () => {
    expect(editDistance("Ø10", "Ø10")).toBe(0);
    expect(editDistance("Ø10", "Ø1O")).toBe(1);
    expect(editDistance("kitten", "sitting")).toBe(3);
  });

  it("gives zero error and an exact match for identical text", () => {
    expect(scoreText([{ truth: "50 ±0.1", predicted: "50 ±0.1" }])).toMatchObject({
      cer: 0,
      wer: 0,
      exactMatch: 1,
    });
  });

  it("computes character error rate over all ground-truth characters", () => {
    // "Ø10" read as "Ø1O": one substitution over three characters
    const s = scoreText([{ truth: "Ø10", predicted: "Ø1O" }]);
    expect(s.cer).toBeCloseTo(1 / 3, 6);
    expect(s.exactMatch).toBe(0);
  });

  it("computes word error rate over words, not characters", () => {
    // "R5 H7" read as "R5 H" and "R5" and "H7" removed one word: one deletion over two words
    const s = scoreText([{ truth: "R5 H7", predicted: "R5" }]);
    expect(s.wer).toBeCloseTo(1 / 2, 6);
  });

  it("returns null rates when there is nothing to compare", () => {
    expect(scoreText([])).toEqual({ cer: null, wer: null, exactMatch: null, pairs: 0 });
  });
});
