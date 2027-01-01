import { describe, expect, it } from "vitest";

import { validateAnnotations, type ManifestImage } from "@/lib/pivot/annotations";
import {
  acceptSuggestion,
  checkHashes,
  datasetReadiness,
  nextIncompleteDrawing,
  actionForKey,
  addLabel,
  clampBox,
  drawingProgress,
  exportVerified,
  fromDraft,
  moveLabel,
  resizeLabel,
  rejectSuggestion,
  splitProgress,
  startDrawing,
  toDraft,
  updateLabel,
  verifyLabel,
  type EditorState,
  type Suggestion,
} from "@/lib/pivot/annotation-editor";

const SHA = "a".repeat(64);
const manifest: ManifestImage[] = [
  { file: "train1.png", width: 1000, height: 500, sha256: SHA, split: "train" },
  { file: "val1.png", width: 800, height: 400, sha256: "b".repeat(64), split: "val" },
  { file: "test1.png", width: 800, height: 400, sha256: "c".repeat(64), split: "test" },
];

function open(): EditorState {
  return startDrawing({}, manifest[0] as ManifestImage);
}

function withLabel(): { state: EditorState; id: string } {
  const r = addLabel(open(), "train1.png", [100, 100, 200, 140], "dimension_linear", "L1");
  if (!r.ok) throw new Error("setup failed");
  const u = updateLabel(r.state, "train1.png", "L1", {
    text: "25.0",
    nominal: 25,
    unit: "mm",
    upper_tol: 0.1,
    lower_tol: -0.1,
  });
  if (!u.ok) throw new Error("setup edit failed");
  return { state: u.state, id: "L1" };
}

describe("box geometry", () => {
  it("clamps to the drawing and normalises order", () => {
    expect(clampBox([900, 100, 1100, 140], 1000, 500)).toEqual([900, 100, 1000, 140]);
    expect(clampBox([200, 140, 100, 100], 1000, 500)).toEqual([100, 100, 200, 140]);
  });

  it("rejects boxes smaller than 2 px", () => {
    expect(clampBox([10, 10, 11, 50], 1000, 500)).toBeNull();
  });

  it("moves a box without changing its size, clipped at the edge", () => {
    const { state, id } = withLabel();
    const moved = moveLabel(state, "train1.png", id, 5000, 0);
    if (!moved.ok) throw new Error("move failed");
    const box = moved.state["train1.png"]?.labels[0]?.bbox;
    expect(box).toEqual([900, 100, 1000, 140]);
  });

  it("resizes from a corner and keeps the box valid", () => {
    const { state, id } = withLabel();
    const r = resizeLabel(state, "train1.png", id, "se", 300, 180);
    if (!r.ok) throw new Error("resize failed");
    expect(r.state["train1.png"]?.labels[0]?.bbox).toEqual([100, 100, 300, 180]);
  });
});

describe("integrity rules", () => {
  it("adds new labels as unverified", () => {
    const { state } = withLabel();
    expect(state["train1.png"]?.labels[0]?.verified).toBe(false);
  });

  it("clears verification when a label is edited", () => {
    const { state, id } = withLabel();
    const v = verifyLabel(state, "train1.png", id, { name: "Lathika", userId: "user-1" }, "2027-01-02T00:00:00Z", manifest);
    if (!v.ok) throw new Error(v.reason);
    expect(v.state["train1.png"]?.labels[0]?.verified).toBe(true);
    const edited = updateLabel(v.state, "train1.png", id, { text: "26.0" });
    if (!edited.ok) throw new Error("edit failed");
    const label = edited.state["train1.png"]?.labels[0];
    expect(label?.verified).toBe(false);
    expect(label?.verified_by).toBeNull();
  });

  it("requires a verifier name", () => {
    const { state, id } = withLabel();
    const r = verifyLabel(state, "train1.png", id, { name: "   ", userId: "user-1" }, "2027-01-02T00:00:00Z", manifest);
    expect(r.ok).toBe(false);
  });

  it("refuses to verify a label that has a validation error", () => {
    const { state, id } = withLabel();
    const broken = updateLabel(state, "train1.png", id, { unit: null });
    if (!broken.ok) throw new Error("edit failed");
    const r = verifyLabel(
      broken.state,
      "train1.png",
      id,
      { name: "Lathika", userId: "user-1" },
      "2027-01-02T00:00:00Z",
      manifest,
    );
    expect(r.ok).toBe(false);
  });

  it("turns an AI suggestion into an unverified label, never a verified one", () => {
    const s: Suggestion = {
      id: "s1",
      drawing_id: "train1.png",
      class: "dimension_linear",
      text: "25.0",
      bbox: [100, 100, 200, 140],
      confidence: 0.9,
      source: "ai",
    };
    const base = open();
    const withSuggestion: EditorState = {
      ...base,
      "train1.png": { ...base["train1.png"]!, suggestions: [s] },
    };
    const r = acceptSuggestion(withSuggestion, "train1.png", "s1", "L9");
    if (!r.ok) throw new Error("accept failed");
    const d = r.state["train1.png"]!;
    expect(d.suggestions).toHaveLength(0);
    expect(d.labels[0]?.verified).toBe(false);
    expect(d.labels[0]?.notes).toMatch(/Not verified/);
  });

  it("rejects a suggestion without creating a label", () => {
    const s: Suggestion = {
      id: "s1",
      drawing_id: "train1.png",
      class: "dimension_linear",
      text: "x",
      bbox: [1, 1, 50, 50],
      confidence: 0.4,
      source: "ai",
    };
    const base = open();
    const r = rejectSuggestion(
      { ...base, "train1.png": { ...base["train1.png"]!, suggestions: [s] } },
      "train1.png",
      "s1",
    );
    if (!r.ok) throw new Error("reject failed");
    expect(r.state["train1.png"]?.labels).toHaveLength(0);
    expect(r.state["train1.png"]?.suggestions).toHaveLength(0);
  });
});

describe("progress", () => {
  it("marks a drawing complete only with verified labels and nothing pending", () => {
    const { state, id } = withLabel();
    const v = verifyLabel(state, "train1.png", id, { name: "Lathika", userId: "user-1" }, "2027-01-02T00:00:00Z", manifest);
    if (!v.ok) throw new Error(v.reason);
    const p = drawingProgress(v.state, manifest);
    expect(p[0]?.status).toBe("complete");
    expect(splitProgress(v.state, manifest).train.complete).toBe(1);
    expect(splitProgress(v.state, manifest).val.drawings).toBe(1);
  });

  it("does not mark a drawing complete while a suggestion is pending", () => {
    const { state, id } = withLabel();
    const v = verifyLabel(state, "train1.png", id, { name: "Lathika", userId: "user-1" }, "2027-01-02T00:00:00Z", manifest);
    if (!v.ok) throw new Error(v.reason);
    const s: Suggestion = {
      id: "s",
      drawing_id: "train1.png",
      class: "dimension_linear",
      text: "x",
      bbox: [1, 1, 50, 50],
      confidence: 0.5,
      source: "ai",
    };
    const withS: EditorState = {
      ...v.state,
      "train1.png": { ...v.state["train1.png"]!, suggestions: [s] },
    };
    expect(drawingProgress(withS, manifest)[0]?.status).toBe("in_progress");
  });
});

describe("export and draft files", () => {
  it("exports verified labels only", () => {
    const { state, id } = withLabel();
    const v = verifyLabel(state, "train1.png", id, { name: "Lathika", userId: "user-1" }, "2027-01-02T00:00:00Z", manifest);
    if (!v.ok) throw new Error(v.reason);
    const unverified = addLabel(
      v.state,
      "train1.png",
      [300, 100, 400, 140],
      "dimension_linear",
      "L2",
    );
    if (!unverified.ok) throw new Error("add failed");
    const e = exportVerified(unverified.state, manifest);
    if (!e.ok) throw new Error("export refused");
    expect(e.annotations.map((a) => a.id)).toEqual([id]);
  });

  it("refuses to export if a verified label is broken, which the UI normally prevents", () => {
    const { state } = withLabel();
    const forced: EditorState = {
      ...state,
      "train1.png": {
        ...state["train1.png"]!,
        labels: state["train1.png"]!.labels.map((l) => ({
          ...l,
          verified: true,
          verified_by: "x",
          verified_at: "t",
          unit: null,
        })),
      },
    };
    expect(exportVerified(forced, manifest).ok).toBe(false);
  });

  it("does not let unfinished unverified work block the export", () => {
    const { state } = withLabel();
    expect(exportVerified(state, manifest).ok).toBe(true);
  });

  it("round-trips a draft and rejects a drawing whose hash has changed", () => {
    const { state } = withLabel();
    const draft = JSON.parse(JSON.stringify(toDraft(state, "2027-01-02T00:00:00Z")));
    const loaded = fromDraft(draft, manifest);
    expect(loaded.ok).toBe(true);
    const changed = {
      ...draft,
      drawings: draft.drawings.map((d: { drawing_sha256: string }) => ({
        ...d,
        drawing_sha256: "f".repeat(64),
      })),
    };
    expect(fromDraft(changed, manifest).ok).toBe(false);
  });

  it("rejects files that are not drafts", () => {
    expect(fromDraft({ format: "other" }, manifest).ok).toBe(false);
  });

  it("exported labels pass the same validator the evaluation uses", () => {
    const { state, id } = withLabel();
    const v = verifyLabel(state, "train1.png", id, { name: "Lathika", userId: "user-1" }, "2027-01-02T00:00:00Z", manifest);
    if (!v.ok) throw new Error(v.reason);
    const e = exportVerified(v.state, manifest);
    if (!e.ok) throw new Error("export refused");
    expect(validateAnnotations(e.annotations, manifest).valid).toBe(true);
  });
});

describe("keyboard shortcuts", () => {
  it("maps keys to actions", () => {
    expect(actionForKey("v")).toBe("verify");
    expect(actionForKey("V")).toBe("verify");
    expect(actionForKey("Delete")).toBe("delete");
    expect(actionForKey("ArrowLeft")).toBe("nudge_left");
    expect(actionForKey("s", { ctrl: true })).toBe("save");
    expect(actionForKey("q")).toBeNull();
    expect(actionForKey("v", { ctrl: true })).toBeNull();
  });
});

describe("phase 1 and 2 rules", () => {
  const signed = { name: "Lathika", userId: "user-1" };

  it("refuses verification without an authenticated user id", () => {
    const { state, id } = withLabel();
    const r = verifyLabel(state, "train1.png", id, { name: "Lathika", userId: null }, "2027-01-02T00:00:00Z", manifest);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Sign in/);
  });

  it("records the verifier's user id and a verification event", () => {
    const { state, id } = withLabel();
    const r = verifyLabel(state, "train1.png", id, signed, "2027-01-02T00:00:00Z", manifest);
    if (!r.ok) throw new Error(r.reason);
    const label = r.state["train1.png"]?.labels[0];
    expect(label?.verified_user_id).toBe("user-1");
    expect(label?.history).toEqual([{ action: "verified", by: "Lathika", user_id: "user-1", at: "2027-01-02T00:00:00Z", reason: null }]);
  });

  it("keeps the history when a verified label is edited, and invalidates the verification", () => {
    const { state, id } = withLabel();
    const v = verifyLabel(state, "train1.png", id, signed, "2027-01-02T00:00:00Z", manifest);
    if (!v.ok) throw new Error(v.reason);
    const e = updateLabel(v.state, "train1.png", id, { text: "26.0" }, "2027-01-03T00:00:00Z");
    if (!e.ok) throw new Error("edit failed");
    const label = e.state["train1.png"]?.labels[0];
    expect(label?.verified).toBe(false);
    expect(label?.verified_user_id).toBeNull();
    expect(label?.history?.map((h) => h.action)).toEqual(["verified", "invalidated"]);
    expect(label?.history?.[1]?.reason).toBe("Label edited");
  });

  it("moving a verified box also invalidates it", () => {
    const { state, id } = withLabel();
    const v = verifyLabel(state, "train1.png", id, signed, "2027-01-02T00:00:00Z", manifest);
    if (!v.ok) throw new Error(v.reason);
    const m = moveLabel(v.state, "train1.png", id, 3, 0, "2027-01-03T00:00:00Z");
    if (!m.ok) throw new Error("move failed");
    expect(m.state["train1.png"]?.labels[0]?.verified).toBe(false);
  });

  it("marks an accepted AI suggestion as reviewed once a person edits it", () => {
    const base = open();
    const s = { id: "s1", drawing_id: "train1.png", class: "dimension_linear" as const, text: "25.0", bbox: [100, 100, 200, 140] as [number, number, number, number], confidence: 0.9, source: "ai" as const };
    const withS = { ...base, "train1.png": { ...base["train1.png"]!, suggestions: [s] } };
    const a = acceptSuggestion(withS, "train1.png", "s1", "L9");
    if (!a.ok) throw new Error("accept failed");
    expect(a.state["train1.png"]?.labels[0]?.origin).toBe("ai_accepted");
    const e = updateLabel(a.state, "train1.png", "L9", { nominal: 25 });
    if (!e.ok) throw new Error("edit failed");
    expect(e.state["train1.png"]?.labels[0]?.origin).toBe("ai_reviewed");
    expect(e.state["train1.png"]?.labels[0]?.verified).toBe(false);
  });

  it("detects a drawing whose hash no longer matches the manifest", () => {
    const { state } = withLabel();
    const changed = { ...state, "train1.png": { ...state["train1.png"]!, drawing_sha256: "f".repeat(64) } };
    expect(checkHashes(changed, manifest)).toHaveLength(1);
    expect(exportVerified(changed, manifest).ok).toBe(false);
  });

  it("does not use a test-split drawing as the next incomplete drawing unless asked", () => {
    const state = open();
    expect(nextIncompleteDrawing(state, manifest, "train1.png")).toBe("val1.png");
    expect(nextIncompleteDrawing(state, manifest, "val1.png")).toBe("train1.png");
    expect(nextIncompleteDrawing(state, manifest, "val1.png", true)).toBe("test1.png");
  });

  it("reports missing train and val drawings, but not test drawings", () => {
    const r = datasetReadiness(open(), manifest);
    expect(r.missing).toEqual(["train1.png", "val1.png"].sort().filter((f) => f === "train1.png" || f === "val1.png"));
    expect(r.missing).not.toContain("test1.png");
  });
});
