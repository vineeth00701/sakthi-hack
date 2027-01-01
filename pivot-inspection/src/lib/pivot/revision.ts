// Revision compare and release rules, ported from revision_engine.py and main.py.
import type { Characteristic } from "./types";

export const layoutKey = (name: string, drawingRev: string, layoutRev: string) =>
  [name, drawingRev, layoutRev].map((x) => x.trim()).join(" | ");

/** Why a layout cannot be released yet, or null when it can. */
export function releaseProblem(chars: Characteristic[], approvedBy: string): string | null {
  if (!chars.length) return "There is nothing to save yet.";
  if (!approvedBy.trim()) return "Enter the inspector's name to release the layout.";
  const pending = chars.filter((c) => !c.verified).map((c) => c.balloon_no);
  if (pending.length) {
    const shown = pending.slice(0, 10).join(", ") + (pending.length > 10 ? "…" : "");
    return `${pending.length} characteristic(s) are not verified yet: ${shown}`;
  }
  const empty = chars
    .filter((c) => c.nominal === null && !(c.notes || "").trim())
    .map((c) => c.balloon_no);
  if (empty.length)
    return `No value or note entered for balloon(s) ${empty.slice(0, 10).join(", ")}.`;
  const inverted = chars
    .filter(
      (c) => c.upper_limit !== null && c.lower_limit !== null && c.upper_limit < c.lower_limit,
    )
    .map((c) => c.balloon_no);
  if (inverted.length)
    return `Upper limit is below lower limit for balloon(s) ${inverted.slice(0, 10).join(", ")}.`;
  return null;
}

/** Minimum-cost one-to-one assignment (Hungarian method) on a square matrix. */
function assign(cost: number[][]): number[] {
  const n = cost.length;
  const u = new Array<number>(n + 1).fill(0);
  const v = new Array<number>(n + 1).fill(0);
  const p = new Array<number>(n + 1).fill(0);
  const way = new Array<number>(n + 1).fill(0);
  for (let i = 1; i <= n; i++) {
    p[0] = i;
    let j0 = 0;
    const minv = new Array<number>(n + 1).fill(Infinity);
    const used = new Array<boolean>(n + 1).fill(false);
    do {
      used[j0] = true;
      const i0 = p[j0] ?? 0;
      let delta = Infinity;
      let j1 = 0;
      for (let j = 1; j <= n; j++) {
        if (used[j]) continue;
        const cur = (cost[i0 - 1]?.[j - 1] ?? 0) - (u[i0] ?? 0) - (v[j] ?? 0);
        if (cur < (minv[j] ?? Infinity)) {
          minv[j] = cur;
          way[j] = j0;
        }
        if ((minv[j] ?? Infinity) < delta) {
          delta = minv[j] ?? Infinity;
          j1 = j;
        }
      }
      for (let j = 0; j <= n; j++) {
        if (used[j]) {
          const pj = p[j] ?? 0;
          u[pj] = (u[pj] ?? 0) + delta;
          v[j] = (v[j] ?? 0) - delta;
        } else {
          minv[j] = (minv[j] ?? Infinity) - delta;
        }
      }
      j0 = j1;
    } while ((p[j0] ?? 0) !== 0);
    do {
      const j1 = way[j0] ?? 0;
      p[j0] = p[j1] ?? 0;
      j0 = j1;
    } while (j0);
  }
  const rowToCol = new Array<number>(n).fill(-1);
  for (let j = 1; j <= n; j++) {
    const row = p[j] ?? 0;
    if (row > 0) rowToCol[row - 1] = j - 1;
  }
  return rowToCol;
}

const FAR = 10;

/**
 * Best one-to-one pairing {index in B: index in A}. Features pair only with
 * the same type: same value anywhere nearby, or a new value in the same spot.
 */
function match(revA: Characteristic[], revB: Characteristic[]): Map<number, number> {
  const pairs = new Map<number, number>();
  if (!revA.length || !revB.length) return pairs;
  const centres = [...revA, ...revB].map((c) => c.center).filter(Boolean);
  const diag =
    Math.hypot(
      Math.max(1, ...centres.map((p) => p[0])),
      Math.max(1, ...centres.map((p) => p[1])),
    ) || 1;
  const n = Math.max(revA.length, revB.length);
  const cost = Array.from({ length: n }, () => new Array<number>(n).fill(FAR));
  revB.forEach((b, j) => {
    const row = cost[j];
    if (!row) return;
    revA.forEach((a, i) => {
      if (a.type !== b.type) return;
      const d =
        a.center && b.center
          ? Math.hypot(a.center[0] - b.center[0], a.center[1] - b.center[1]) / diag
          : a.zone === b.zone
            ? 0
            : 1;
      const same = a.nominal === b.nominal;
      if (same && d < 0.25) row[i] = d;
      else if (!same && d < 0.04) row[i] = 0.3 + d;
    });
  });
  assign(cost).forEach((i, j) => {
    if (j < revB.length && i >= 0 && i < revA.length && (cost[j]?.[i] ?? FAR) < FAR)
      pairs.set(j, i);
  });
  return pairs;
}

/** What an inspector checks. Spacing in the text does not matter. */
function requirement(c: Characteristic): string {
  const num = (v: number | null | undefined) =>
    v === null || v === undefined ? null : +Number(v).toFixed(4);
  return JSON.stringify([
    c.type,
    num(c.nominal),
    num(c.upper_tol),
    num(c.lower_tol),
    c.unit || "mm",
    c.quantity || 1,
    num(c.depth),
    c.nominal !== null ? null : String(c.specification),
  ]);
}

export interface ModifiedItem {
  balloon_no: number;
  prev_spec: string;
  new_spec: string;
  zone: string;
  item: Characteristic;
}
export interface RevisionDiff {
  total_a: number;
  total_b: number;
  unchanged_count: number;
  added_count: number;
  removed_count: number;
  modified_count: number;
  added: Characteristic[];
  removed: Characteristic[];
  modified: ModifiedItem[];
  unchanged: Characteristic[];
}

/**
 * Diffs two revisions. Unchanged and modified features keep their old balloon
 * number; new features continue after the last number used.
 */
export function compareRevisions(revA: Characteristic[], revB: Characteristic[]): RevisionDiff {
  const pairs = match(revA, revB);
  const unchanged: Characteristic[] = [];
  const modified: ModifiedItem[] = [];
  const added: Characteristic[] = [];
  const matchedA = new Set<number>();
  let highest = Math.max(0, ...revA.map((c) => Number(c.balloon_no) || 0));

  revB.forEach((source, j) => {
    const b = { ...source };
    const i = pairs.get(j);
    const a = i === undefined ? undefined : revA[i];
    if (i === undefined || !a) {
      highest += 1;
      b.balloon_no = highest;
      added.push(b);
      return;
    }
    matchedA.add(i);
    b.balloon_no = a.balloon_no;
    if (requirement(a) === requirement(b)) unchanged.push(b);
    else
      modified.push({
        balloon_no: a.balloon_no,
        prev_spec: a.specification,
        new_spec: b.specification,
        zone: b.zone,
        item: b,
      });
  });
  const removed = revA.filter((_, i) => !matchedA.has(i));
  return {
    total_a: revA.length,
    total_b: revB.length,
    unchanged_count: unchanged.length,
    added_count: added.length,
    removed_count: removed.length,
    modified_count: modified.length,
    added,
    removed,
    modified,
    unchanged,
  };
}

/** One added, removed or changed item, as stored in revision_history.diff_details. */
export interface DiffDetail {
  kind: "added" | "removed" | "modified";
  balloon_no: number;
  zone: string;
  type: string;
  specification: string;
  /** The earlier specification, for modified items only. */
  prev_specification: string | null;
  nominal: number | null;
  lower_limit: number | null;
  upper_limit: number | null;
}

/** Flattens a comparison into the rows stored in revision_history.diff_details. Unchanged items are not stored. */
export function diffDetails(diff: RevisionDiff): DiffDetail[] {
  const row = (kind: DiffDetail["kind"], c: Characteristic, prev: string | null): DiffDetail => ({
    kind,
    balloon_no: c.balloon_no,
    zone: c.zone,
    type: c.type,
    specification: c.specification,
    prev_specification: prev,
    nominal: c.nominal,
    lower_limit: c.lower_limit,
    upper_limit: c.upper_limit,
  });
  return [
    ...diff.added.map((c) => row("added", c, null)),
    ...diff.removed.map((c) => row("removed", c, null)),
    ...diff.modified.map((m) => row("modified", m.item, m.prev_spec)),
  ];
}
