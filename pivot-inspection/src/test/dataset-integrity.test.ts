import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { parseAnnotations, validateAnnotations, type ManifestImage } from "@/lib/pivot/annotations";

const root = resolve(__dirname, "../..");
const manifest = JSON.parse(readFileSync(resolve(root, "ml/dataset/manifest.json"), "utf8")) as {
  images: (ManifestImage & { group_id: string; usability: string })[];
};
const labels = parseAnnotations(
  JSON.parse(readFileSync(resolve(root, "ml/labels/annotations.json"), "utf8")),
);

describe("dataset integrity", () => {
  it("has unique file names and 64-character hashes", () => {
    const files = manifest.images.map((m) => m.file);
    expect(new Set(files).size).toBe(files.length);
    for (const m of manifest.images) expect(m.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("keeps each near-duplicate group entirely inside one split (no leakage)", () => {
    const splitsByGroup = new Map<string, Set<string>>();
    for (const m of manifest.images) {
      const set = splitsByGroup.get(m.group_id) ?? new Set<string>();
      set.add(m.split);
      splitsByGroup.set(m.group_id, set);
    }
    for (const [group, splits] of splitsByGroup) expect([group, splits.size]).toEqual([group, 1]);
  });

  it("uses only the three known splits", () => {
    expect(new Set(manifest.images.map((m) => m.split))).toEqual(new Set(["train", "val", "test"]));
  });

  it("label file is valid and has no unverified labels marked as verified", () => {
    const report = validateAnnotations(labels, manifest.images);
    expect(report.errors).toEqual([]);
    for (const l of labels) if (l.verified) expect(l.verified_by && l.verified_at).toBeTruthy();
  });
});
