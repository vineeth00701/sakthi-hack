import { describe, expect, it } from "vitest";

import { diffCounts, groupByDrawing, layoutStats, percent } from "@/lib/pivot/history-stats";
import type { Characteristic } from "@/lib/pivot/types";

const char = (over: Partial<Characteristic>): Characteristic => ({
  id: 1, balloon_no: 1, type: "LinearDimensioning", description: "", raw_ocr: "", specification: "10 ±0.1", nominal: 10,
  upper_tol: 0.1, lower_tol: -0.1, upper_limit: 10.1, lower_limit: 9.9, unit: "mm", is_critical: false, suggested_tool: "",
  actual_measurement: null, pass_fail: "Pending", view: "", zone: "A-1", confidence: 1, bbox: [0, 0, 1, 1], center: [0, 0],
  verified: false, notes: "", quantity: 1, depth: null, tolerance_source: "drawing", read_state: "ready", read_reason: "",
  ...over,
});

describe("My History counts", () => {
  it("counts verification and measured results exactly as the saved layout records them", () => {
    const stats = layoutStats([
      char({ verified: true, pass_fail: "Pass", is_critical: true }),
      char({ verified: true, pass_fail: "Fail" }),
      char({ read_state: "review" }),
      char({ read_state: "incomplete" }),
      char({}),
    ]);
    expect(stats).toEqual({ total: 5, verified: 2, critical: 1, review: 2, pass: 1, fail: 1, pending: 3 });
  });

  it("does not count a verified characteristic as needing review", () => {
    expect(layoutStats([char({ verified: true, read_state: "review" })]).review).toBe(0);
  });

  it("reads the counts a revision comparison stored, and treats missing ones as zero", () => {
    expect(diffCounts({ unchanged_count: 5, added_count: 2, modified_count: 1, removed_count: 0 })).toEqual({ unchanged: 5, added: 2, modified: 1, removed: 0 });
    expect(diffCounts(null)).toEqual({ unchanged: 0, added: 0, modified: 0, removed: 0 });
  });

  it("groups layouts by drawing and keeps newest-first order", () => {
    const groups = groupByDrawing([{ drawing_name: "b.pdf", n: 1 }, { drawing_name: "a.pdf", n: 2 }, { drawing_name: "b.pdf", n: 3 }]);
    expect(groups.map((g) => [g.drawing_name, g.layouts.map((l) => l.n)])).toEqual([["b.pdf", [1, 3]], ["a.pdf", [2]]]);
  });

  it("gives 0% rather than dividing by zero", () => {
    expect(percent(0, 0)).toBe(0);
    expect(percent(1, 3)).toBe(33);
  });
});
