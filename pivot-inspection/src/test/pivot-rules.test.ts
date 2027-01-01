import { describe, expect, it } from "vitest";

import { toDetections } from "@/lib/pivot/detections";
import {
  classify,
  cleanText,
  parseCallout,
  parseSpecification,
  recommendTool,
  TOOL_RECOMMENDATIONS,
} from "@/lib/pivot/parse";
import { compareRevisions, releaseProblem } from "@/lib/pivot/revision";
import type { Characteristic } from "@/lib/pivot/types";

const char = (over: Partial<Characteristic>): Characteristic => ({
  id: 1,
  balloon_no: 1,
  type: "LinearDimensioning",
  description: "",
  raw_ocr: "",
  specification: "50",
  nominal: 50,
  upper_tol: 0.3,
  lower_tol: -0.3,
  upper_limit: 50.3,
  lower_limit: 49.7,
  unit: "mm",
  is_critical: false,
  suggested_tool: "",
  actual_measurement: null,
  pass_fail: "Pending",
  view: "General View",
  zone: "A-1",
  confidence: 1,
  bbox: [90, 90, 110, 110],
  center: [100, 100],
  verified: true,
  notes: "",
  quantity: 1,
  depth: null,
  tolerance_source: "ISO 2768-m",
  read_state: "ready",
  read_reason: "",
  ...over,
});

describe("callout parsing", () => {
  it("uses ISO 2768-m: ±0.3 at 50 mm, ±0.2 at 25 mm, ±0.1 at 5 mm", () => {
    expect(parseSpecification("50")).toMatchObject({
      upper_limit: 50.3,
      lower_limit: 49.7,
      tolerance_source: "ISO 2768-m",
    });
    expect(parseSpecification("25")).toMatchObject({ upper_tol: 0.2, lower_tol: -0.2 });
    expect(parseSpecification("5")).toMatchObject({ upper_tol: 0.1 });
  });
  it("marks sizes below 0.5 mm incomplete because the standard gives no value", () => {
    expect(parseCallout("0.3")).toMatchObject({
      nominal: 0.3,
      upper_limit: null,
      read_state: "incomplete",
    });
  });
  it("reads a symmetric tolerance from the drawing", () => {
    expect(parseSpecification("Ø25 ±0.05", "Diameter")).toMatchObject({
      nominal: 25,
      upper_limit: 25.05,
      lower_limit: 24.95,
      tolerance_source: "drawing",
      is_critical: false,
    });
  });
  it("reads an asymmetric tolerance", () => {
    expect(parseSpecification("50 +0.1/-0.05")).toMatchObject({
      nominal: 50,
      upper_limit: 50.1,
      lower_limit: 49.95,
    });
  });
  it("treats ±0.01 as critical and ±0.05 as not", () => {
    expect(parseSpecification("10 ±0.01").is_critical).toBe(true);
    expect(parseSpecification("10 ±0.05").is_critical).toBe(false);
  });
  it('reads "2X R3" as two radii of 3, not nominal 2', () => {
    expect(parseCallout("2X R3")).toMatchObject({ type: "Radius", nominal: 3, quantity: 2 });
  });
  it("reads quantity and depth", () => {
    expect(parseCallout("2X Ø16 ↧20")).toMatchObject({
      type: "Diameter",
      nominal: 16,
      quantity: 2,
      depth: 20,
    });
  });
  it("checks threads by gauge, with no limits", () => {
    expect(parseCallout("M8X1.25")).toMatchObject({
      type: "Thread",
      nominal: 8,
      tolerance_source: "gauge",
      upper_limit: null,
    });
  });
  it("treats surface roughness as a maximum", () => {
    expect(parseCallout("Ra 1.6")).toMatchObject({
      type: "SurfaceFinish",
      upper_limit: 1.6,
      lower_limit: 0,
      unit: "µm",
    });
  });
  it("classifies angles and chamfers", () => {
    expect(classify(cleanText("105°"))).toBe("Angular");
    expect(classify(cleanText("1 X 45°"))).toBe("Chamfer");
    expect(classify(cleanText("DRAWN BY"))).toBeNull();
  });
  it("does not flag loose unilateral tolerance +0.1/-0 as critical or tight micrometer", () => {
    const parsed = parseSpecification("25 +0.1/-0");
    expect(parsed).toMatchObject({
      nominal: 25,
      upper_limit: 25.1,
      lower_limit: 25,
      is_critical: false,
    });
    expect(recommendTool("Diameter", parsed)).toBe(TOOL_RECOMMENDATIONS.std_diam);
  });
  it("parses limit dimensions, leading-dot decimals, reference, basic, threads with class, Rz, and GD&T", () => {
    expect(parseCallout("25.05/24.95")).toMatchObject({
      nominal: 25,
      upper_limit: 25.05,
      lower_limit: 24.95,
      tolerance_source: "drawing",
    });
    expect(parseCallout("10 ±.05")).toMatchObject({
      nominal: 10,
      upper_tol: 0.05,
      lower_tol: -0.05,
      tolerance_source: "drawing",
    });
    expect(parseCallout("(50)")).toMatchObject({
      nominal: 50,
      upper_limit: null,
      tolerance_source: "reference",
      read_state: "ready",
    });
    expect(parseCallout("[50]")).toMatchObject({
      nominal: 50,
      upper_limit: null,
      tolerance_source: "basic",
      read_state: "ready",
    });
    expect(parseCallout("M8X1.25-6H")).toMatchObject({
      type: "Thread",
      nominal: 8,
      tolerance_source: "gauge",
    });
    expect(parseCallout("Rz 6.3 µm")).toMatchObject({
      type: "SurfaceFinish",
      upper_limit: 6.3,
      lower_limit: 0,
      unit: "µm",
    });
    expect(parseCallout("⌵ Ø12")).toMatchObject({ type: "Countersink", nominal: 12 });
    expect(parseCallout("⌴ Ø16")).toMatchObject({ type: "Counterbore", nominal: 16 });
    expect(parseCallout("⌖ | Ø0.05 | A | B")).toMatchObject({
      type: "GD&T",
      nominal: 0.05,
      tolerance_source: "gdt",
      read_state: "review",
    });
  });
  it("normalizes OCR ambiguities and deduplicates overlapping identical detections", () => {
    const dets = toDetections(
      [
        { text: "φ25 +/-0.05", category: "dimension", box: [100, 100, 200, 140], confidence: 0.72 },
        { text: "Ø25 ±0.05", category: "dimension", box: [102, 102, 202, 142], confidence: 0.94 },
        { text: "105˚", category: "dimension", box: [500, 100, 560, 140], confidence: 0.9 },
      ],
      1000,
      1000,
    );
    expect(dets).toHaveLength(2);
    expect(dets[0]).toMatchObject({ value: "Ø25 ±0.05", confidence: 0.94, type: "Diameter" });
    expect(dets[1]).toMatchObject({ value: "105°", type: "Angular" });
  });
});

describe("release gate", () => {
  it("needs an inspector name", () => {
    expect(releaseProblem([char({})], "  ")).toMatch(/inspector/);
  });
  it("needs every characteristic verified", () => {
    expect(
      releaseProblem([char({}), char({ id: 2, balloon_no: 2, verified: false })], "Asha"),
    ).toMatch(/1 characteristic\(s\) are not verified yet: 2/);
  });
  it("needs a value or a note on each balloon", () => {
    expect(releaseProblem([char({ nominal: null })], "Asha")).toMatch(/No value or note/);
    expect(releaseProblem([char({ nominal: null, notes: "Visual check" })], "Asha")).toBeNull();
  });
  it("allows release when everything is verified", () => {
    expect(releaseProblem([char({})], "Asha")).toBeNull();
  });
  it("blocks release when upper limit is below lower limit", () => {
    expect(releaseProblem([char({ upper_limit: 49.5, lower_limit: 50.5 })], "Asha")).toMatch(
      /Upper limit is below lower limit/,
    );
  });
});

describe("revision compare", () => {
  it("treats unit change as modified", () => {
    const d = compareRevisions([char({ unit: "mm" })], [char({ unit: "in" })]);
    expect(d.modified_count).toBe(1);
    expect(d.unchanged_count).toBe(0);
  });
  it("keeps balloon numbers for unchanged and modified features and continues after the last one for new ones", () => {
    const a = [
      char({ id: 1, balloon_no: 4, nominal: 50, center: [100, 100] }),
      char({ id: 2, balloon_no: 7, nominal: 20, specification: "20", center: [800, 600] }),
      char({ id: 3, balloon_no: 9, nominal: 12, specification: "12", center: [400, 900] }),
    ];
    const b = [
      char({ id: 1, balloon_no: 1, nominal: 50, center: [110, 105] }),
      char({ id: 2, balloon_no: 2, nominal: 22, specification: "22", center: [802, 601] }),
      char({
        id: 3,
        balloon_no: 3,
        type: "Diameter",
        nominal: 6,
        specification: "Ø6",
        center: [500, 300],
      }),
    ];
    const d = compareRevisions(a, b);
    expect(d.unchanged.map((c) => c.balloon_no)).toEqual([4]);
    expect(d.modified.map((m) => [m.balloon_no, m.prev_spec, m.new_spec])).toEqual([
      [7, "20", "22"],
    ]);
    expect(d.added.map((c) => c.balloon_no)).toEqual([10]);
    expect(d.removed.map((c) => c.balloon_no)).toEqual([9]);
  });
});
