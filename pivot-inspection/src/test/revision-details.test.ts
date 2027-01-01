import { describe, expect, it } from "vitest";

import { compareRevisions, diffDetails } from "@/lib/pivot/revision";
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
  tolerance_source: "drawing",
  read_state: "ready",
  read_reason: "",
  ...over,
});

// Matching pairs items of the same type at the same place. Each item sits somewhere different.
const revA = [
  char({ id: 1, balloon_no: 1, specification: "50", nominal: 50, zone: "A-1", center: [100, 100] }),
  char({
    id: 2,
    balloon_no: 2,
    specification: "Ø8",
    type: "Diameter",
    nominal: 8,
    upper_tol: 0.1,
    lower_tol: 0,
    upper_limit: 8.1,
    lower_limit: 8,
    zone: "B-2",
    center: [300, 300],
  }),
  char({
    id: 3,
    balloon_no: 3,
    specification: "R5",
    type: "Radius",
    nominal: 5,
    zone: "C-3",
    center: [500, 100],
  }),
];

// Item 2 changed (diameter), the radius is removed, and a thread is added
const revB = [
  char({ id: 1, balloon_no: 1, specification: "50", nominal: 50, zone: "A-1", center: [100, 100] }),
  char({
    id: 2,
    balloon_no: 2,
    specification: "Ø9",
    type: "Diameter",
    nominal: 9,
    upper_tol: 0.1,
    lower_tol: 0,
    upper_limit: 9.1,
    lower_limit: 9,
    zone: "B-2",
    center: [300, 300],
  }),
  char({
    id: 4,
    balloon_no: 0,
    specification: "M8X1.25-6H",
    type: "Thread",
    nominal: 8,
    zone: "D-4",
    center: [700, 700],
  }),
];

describe("diffDetails", () => {
  const diff = compareRevisions(revA, revB);
  const details = diffDetails(diff);

  it("stores one row for each added, removed and modified item", () => {
    expect(details).toHaveLength(diff.added_count + diff.removed_count + diff.modified_count);
    expect(details).toHaveLength(3);
  });

  it("does not store unchanged items", () => {
    expect(details.map((d) => d.kind).sort()).toEqual(["added", "modified", "removed"]);
  });

  it("keeps the previous specification on a modified item only", () => {
    const modified = details.find((d) => d.kind === "modified");
    expect(modified).toMatchObject({
      balloon_no: 2,
      specification: "Ø9",
      prev_specification: "Ø8",
      nominal: 9,
    });
    expect(
      details.filter((d) => d.kind !== "modified").every((d) => d.prev_specification === null),
    ).toBe(true);
  });

  it("keeps the old balloon number for a removed item and the new number for an added one", () => {
    expect(details.find((d) => d.kind === "removed")).toMatchObject({
      balloon_no: 3,
      specification: "R5",
      zone: "C-3",
    });
    expect(details.find((d) => d.kind === "added")).toMatchObject({
      balloon_no: 4,
      specification: "M8X1.25-6H",
      zone: "D-4",
    });
  });

  it("produces a JSON array that survives a round trip, as the database column requires", () => {
    const stored = JSON.parse(JSON.stringify(details));
    expect(Array.isArray(stored)).toBe(true);
    expect(stored).toEqual(details);
  });

  it("returns an empty array when the revisions match", () => {
    expect(diffDetails(compareRevisions(revA, revA))).toEqual([]);
  });
});
