import { describe, expect, it } from "vitest";

import {
  averagePrecision,
  boxIou,
  COCO_IOU_THRESHOLDS,
  evaluateDetection,
  type DetPred,
  type DetTruth,
} from "@/lib/pivot/detection-eval";

const T = (
  id: string,
  drawing: string,
  cls: string,
  bbox: [number, number, number, number],
): DetTruth => ({ id, drawing_id: drawing, class: cls, bbox });
const P = (
  id: string,
  drawing: string,
  cls: string,
  bbox: [number, number, number, number],
  confidence: number,
): DetPred => ({ id, drawing_id: drawing, class: cls, bbox, confidence });

describe("box IoU", () => {
  it("computes intersection over union", () => {
    expect(boxIou([0, 0, 10, 10], [0, 0, 10, 10])).toBe(1);
    expect(boxIou([0, 0, 10, 10], [0, 0, 10, 6])).toBeCloseTo(0.6, 9);
    expect(boxIou([0, 0, 10, 10], [20, 0, 30, 10])).toBe(0);
  });
});

describe("all-point AP", () => {
  it("matches a hand-computed example: TP, FP, TP ranked by confidence", () => {
    // Two truths; predictions at 0.9 (TP), 0.8 (FP), 0.7 (TP). Curve: (R .5, P 1), (R .5, P .5), (R 1, P 2/3).
    // AP = 0.5 * 1 + 0.5 * 2/3 = 0.8333…
    const r = evaluateDetection(
      [T("a", "d", "c", [0, 0, 10, 10]), T("b", "d", "c", [20, 0, 30, 10])],
      [
        P("p1", "d", "c", [0, 0, 10, 10], 0.9),
        P("p2", "d", "c", [50, 50, 60, 60], 0.8),
        P("p3", "d", "c", [20, 0, 30, 10], 0.7),
      ],
    );
    expect(r.classes[0]?.ap50).toBeCloseTo(5 / 6, 9);
    expect(r.falsePositives.map((p) => p.id)).toEqual(["p2"]);
    expect(r.falseNegatives).toHaveLength(0);
  });

  it("is 1 for a perfect detector at every COCO threshold", () => {
    const r = evaluateDetection(
      [T("a", "d", "c", [0, 0, 10, 10])],
      [P("p", "d", "c", [0, 0, 10, 10], 0.99)],
    );
    expect(r.map50).toBe(1);
    expect(r.map50_95).toBe(1);
  });

  it("separates AP50 from AP50–95: a 0.6-IoU box passes 0.5 to 0.6 only", () => {
    const r = evaluateDetection(
      [T("a", "d", "c", [0, 0, 10, 10])],
      [P("p", "d", "c", [0, 0, 10, 6], 0.9)],
    );
    expect(r.map50).toBe(1);
    // thresholds 0.50, 0.55, 0.60 pass (3 of 10)
    expect(r.map50_95).toBeCloseTo(0.3, 9);
    expect(COCO_IOU_THRESHOLDS).toHaveLength(10);
  });

  it("does not match across drawings or classes", () => {
    const r = evaluateDetection(
      [T("a", "d1", "c", [0, 0, 10, 10])],
      [P("p", "d2", "c", [0, 0, 10, 10], 0.9), P("q", "d1", "other", [0, 0, 10, 10], 0.9)],
    );
    expect(r.map50).toBe(0);
    expect(r.falsePositives).toHaveLength(2);
  });

  it("uses each truth box at most once", () => {
    const r = evaluateDetection(
      [T("a", "d", "c", [0, 0, 10, 10])],
      [P("p", "d", "c", [0, 0, 10, 10], 0.9), P("q", "d", "c", [0, 0, 10, 10], 0.8)],
    );
    expect(r.falsePositives.map((p) => p.id)).toEqual(["q"]);
  });

  it("excludes classes without truth from the mean, and lists them", () => {
    const r = evaluateDetection(
      [T("a", "d", "c", [0, 0, 10, 10])],
      [P("p", "d", "c", [0, 0, 10, 10], 0.9), P("q", "d", "ghost", [0, 0, 5, 5], 0.9)],
    );
    expect(r.map50).toBe(1);
    expect(r.classesWithoutTruth).toEqual(["ghost"]);
  });

  it("gives AP 0 for a class with truth and no predictions", () => {
    const r = evaluateDetection([T("a", "d", "c", [0, 0, 10, 10])], []);
    expect(r.classes[0]?.ap50).toBe(0);
    expect(r.map50).toBe(0);
  });

  it("returns undefined AP when there is no truth", () => {
    expect(averagePrecision([], 0)).toBeNull();
  });

  it("reports a real operating point at a confidence threshold", () => {
    const r = evaluateDetection(
      [T("a", "d", "c", [0, 0, 10, 10]), T("b", "d", "c", [20, 0, 30, 10])],
      [P("p1", "d", "c", [0, 0, 10, 10], 0.9), P("p2", "d", "c", [20, 0, 30, 10], 0.1)],
      { operatingConfidence: 0.25 },
    );
    expect(r.operatingPoint).toEqual({
      confidenceThreshold: 0.25,
      precision: 1,
      recall: 0.5,
      truePositives: 1,
      falsePositives: 0,
      falseNegatives: 1,
    });
  });
});
