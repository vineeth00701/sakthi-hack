import { describe, expect, it } from "vitest";

import {
  validateAnnotations,
  toYoloLabels,
  parseAnnotations,
  leadingNumber,
  type Annotation,
  type ManifestImage,
} from "@/lib/pivot/annotations";
import { evaluateSplits, reportToCsv, type Prediction } from "@/lib/pivot/split-eval";

const SHA = "a".repeat(64);
const manifest: ManifestImage[] = [
  { file: "train1.png", width: 1000, height: 500, sha256: SHA, split: "train" },
  { file: "val1.png", width: 1000, height: 500, sha256: "b".repeat(64), split: "val" },
  { file: "test1.png", width: 1000, height: 500, sha256: "c".repeat(64), split: "test" },
];

const base = (over: Partial<Annotation> = {}): Annotation => ({
  id: "a1",
  drawing_id: "train1.png",
  drawing_sha256: SHA,
  class: "dimension_linear",
  text: "25.0",
  bbox: [100, 100, 200, 140],
  nominal: 25,
  upper_tol: 0.1,
  lower_tol: -0.1,
  unit: "mm",
  verified: true,
  verified_by: "reviewer",
  verified_at: "2027-01-02T00:00:00Z",
  notes: "",
  ...over,
});

describe("annotation validation", () => {
  it("accepts a well-formed verified label", () => {
    const r = validateAnnotations([base()], manifest);
    expect(r.valid).toBe(true);
    expect(r.verified).toBe(1);
    expect(r.errors).toEqual([]);
  });

  it("rejects a box outside the drawing and an inverted box", () => {
    const r = validateAnnotations(
      [base({ id: "x", bbox: [900, 100, 1100, 140] }), base({ id: "y", bbox: [50, 80, 40, 90] })],
      manifest,
    );
    expect(r.errors.map((e) => e.code)).toEqual(
      expect.arrayContaining(["box_outside_drawing", "bad_box"]),
    );
  });

  it("rejects a drawing whose hash does not match the manifest", () => {
    const r = validateAnnotations([base({ drawing_sha256: "d".repeat(64) })], manifest);
    expect(r.errors.map((e) => e.code)).toContain("sha_mismatch");
  });

  it("rejects a verified dimension with no nominal value", () => {
    const r = validateAnnotations([base({ nominal: null, unit: null, text: "R" })], manifest);
    expect(r.errors.map((e) => e.code)).toContain("dimension_without_value");
  });

  it("rejects a nominal value without a unit, and a unit without a value", () => {
    const r = validateAnnotations(
      [base({ unit: null }), base({ id: "b", nominal: null, unit: "mm", text: "" })],
      manifest,
    );
    expect(r.errors.map((e) => e.code)).toEqual(
      expect.arrayContaining(["missing_unit", "unit_without_value"]),
    );
  });

  it("rejects an upper tolerance below the lower tolerance", () => {
    const r = validateAnnotations([base({ upper_tol: -0.2, lower_tol: 0.1 })], manifest);
    expect(r.errors.map((e) => e.code)).toContain("tolerance_order");
  });

  it("rejects a verification without a name or time", () => {
    const r = validateAnnotations([base({ verified_by: " " })], manifest);
    expect(r.errors.map((e) => e.code)).toContain("unsigned_verification");
  });

  it("warns when the printed text disagrees with the nominal value, and never changes it", () => {
    const a = base({ text: "26.0", nominal: 25 });
    const r = validateAnnotations([a], manifest);
    expect(r.warnings.map((w) => w.code)).toContain("text_value_differs");
    expect(a.nominal).toBe(25);
  });

  it("warns about likely duplicates on the same drawing", () => {
    const r = validateAnnotations([base({ id: "a" }), base({ id: "b" })], manifest);
    expect(r.warnings.map((w) => w.code)).toContain("duplicate");
  });

  it("flags duplicate ids", () => {
    const r = validateAnnotations(
      [base({ id: "same" }), base({ id: "same", bbox: [300, 300, 400, 340] })],
      manifest,
    );
    expect(r.errors.map((e) => e.code)).toContain("duplicate_id");
  });
});

describe("YOLO export", () => {
  it("exports verified labels only, normalised, with canonical class ids", () => {
    const labels = toYoloLabels(
      [base(), base({ id: "u", verified: false, bbox: [300, 100, 400, 140] })],
      manifest,
    );
    const lines = labels.get("train1.png") ?? [];
    expect(lines).toHaveLength(1);
    const [cls, cx, cy, w, h] = (lines[0] ?? "").split(" ").map(Number);
    expect(cls).toBe(0);
    expect(cx).toBeCloseTo(0.15, 6);
    expect(cy).toBeCloseTo(0.24, 6);
    expect(w).toBeCloseTo(0.1, 6);
    expect(h).toBeCloseTo(0.08, 6);
  });
});

describe("parsing and numbers", () => {
  it("rejects structurally broken label files", () => {
    expect(() => parseAnnotations([{ id: "x" }])).toThrow();
  });

  it("reads the first number in a dimension text", () => {
    expect(leadingNumber("Ø12,5 H7")).toBe(12.5);
    expect(leadingNumber("M10x1.5")).toBe(10);
    expect(leadingNumber("GD&T")).toBeNull();
  });
});

describe("split-aware evaluation", () => {
  const truth = [
    base({ id: "t-train", drawing_id: "train1.png", text: "25.0", bbox: [100, 100, 200, 140] }),
    base({
      id: "t-val",
      drawing_id: "val1.png",
      drawing_sha256: "b".repeat(64),
      text: "10.0",
      bbox: [100, 100, 200, 140],
    }),
    base({
      id: "t-test",
      drawing_id: "test1.png",
      drawing_sha256: "c".repeat(64),
      text: "5.0",
      bbox: [100, 100, 200, 140],
    }),
    base({
      id: "u-train",
      drawing_id: "train1.png",
      verified: false,
      text: "99.0",
      bbox: [400, 100, 500, 140],
    }),
  ];
  const pred = (
    drawing: string,
    text: string,
    bbox: [number, number, number, number],
    confidence = 0.9,
    extra: Partial<Prediction> = {},
  ): Prediction => ({
    drawing_id: drawing,
    class: "dimension_linear",
    text,
    bbox,
    confidence,
    // Extraction values that match the fixture truth, unless a test overrides them
    nominal: 25,
    upper_tol: 0.1,
    lower_tol: -0.1,
    unit: "mm",
    ...extra,
  });

  it("does not score the test split unless final is set", () => {
    const r = evaluateSplits({ annotations: truth, predictions: [], manifest });
    expect(r.splits.find((s) => s.split === "test")?.scored).toBe(false);
    expect(r.settings.test_split_scored).toBe(false);
    expect(r.blockers.join(" ")).toMatch(/locked/);
  });

  it("scores the test split only with final: true", () => {
    const r = evaluateSplits({
      annotations: truth,
      predictions: [pred("test1.png", "5.0", [100, 100, 200, 140])],
      manifest,
      final: true,
    });
    const test = r.splits.find((s) => s.split === "test");
    expect(test?.scored).toBe(true);
    expect(test?.end_to_end?.true_positives).toBe(1);
  });

  it("never counts unverified labels as ground truth", () => {
    const r = evaluateSplits({ annotations: truth, predictions: [], manifest });
    expect(r.splits.find((s) => s.split === "train")?.verified_truth).toBe(1);
  });

  it("detection ignores text, while end-to-end requires exact text", () => {
    const r = evaluateSplits({
      annotations: truth,
      predictions: [pred("train1.png", "25.1", [100, 100, 200, 140])],
      manifest,
    });
    const train = r.splits.find((s) => s.split === "train");
    expect(train?.detection?.map50).toBe(1);
    expect(train?.end_to_end?.true_positives).toBe(0);
    expect(train?.ocr?.boxes_matched).toBe(1);
    expect(train?.ocr?.exact_match_rate).toBe(0);
  });

  it("extraction counts a wrong nominal value even when detection and text are right", () => {
    const r = evaluateSplits({
      annotations: truth,
      predictions: [
        pred("train1.png", "25.0", [100, 100, 200, 140], 0.9, {
          nominal: 24,
          upper_tol: 0.1,
          lower_tol: -0.1,
          unit: "mm",
        }),
      ],
      manifest,
    });
    const train = r.splits.find((s) => s.split === "train");
    const nominal = train?.extraction?.find((f) => f.field === "nominal");
    expect(nominal).toEqual({ field: "nominal", compared: 1, correct: 0, accuracy: 0 });
    expect(train?.end_to_end?.true_positives).toBe(0);
  });

  it("reports false positives and false negatives with their drawing and box", () => {
    const r = evaluateSplits({
      annotations: truth,
      predictions: [
        pred("train1.png", "25.0", [102, 101, 199, 139]),
        pred("train1.png", "25.0", [600, 100, 700, 140], 0.5),
      ],
      manifest,
    });
    const train = r.splits.find((s) => s.split === "train");
    expect(train?.errors.filter((e) => e.kind === "false_positive")).toHaveLength(1);
    expect(train?.errors.filter((e) => e.kind === "false_negative")).toHaveLength(0);
  });

  it("reports blockers when nothing is verified, and leaves metrics empty", () => {
    const r = evaluateSplits({
      annotations: truth.map((a) => ({ ...a, verified: false })),
      predictions: [pred("train1.png", "25.0", [100, 100, 200, 140])],
      manifest,
    });
    expect(r.verified_annotations).toBe(0);
    expect(r.blockers.join(" ")).toMatch(/No verified annotations/);
    const train = r.splits.find((s) => s.split === "train");
    expect(train?.detection?.map50).toBeNull();
    expect(train?.end_to_end?.recall).toBeNull();
  });

  it("writes CSV with detection and end-to-end rows, and no rows for the locked test split", () => {
    const r = evaluateSplits({
      annotations: truth,
      predictions: [pred("train1.png", "25.0", [100, 100, 200, 140])],
      manifest,
    });
    const csv = reportToCsv(r);
    expect(csv.split("\n")[0]).toBe(
      "split,layer,class,truth,predictions,ap50,ap50_95,precision,recall,f1",
    );
    expect(csv).toMatch(/^train,detection,ALL,,,1\.0000,1\.0000/m);
    expect(csv).toMatch(/^train,end_to_end,ALL,1,1,,,1\.0000,1\.0000,1\.0000/m);
    expect(csv).not.toMatch(/^test,/m);
  });
});
