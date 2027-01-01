// Counts shown on My History. Pure: they only summarise what a saved layout
// already records (verified, pass_fail, read_state) and judge nothing themselves.
import type { Characteristic } from "./types";

export interface LayoutStats {
  total: number;
  verified: number;
  critical: number;
  /** Not verified and still flagged for review or incomplete. */
  review: number;
  pass: number;
  fail: number;
  /** No measured value yet, or no limits to judge it against. */
  pending: number;
}

export const EMPTY_STATS: LayoutStats = { total: 0, verified: 0, critical: 0, review: 0, pass: 0, fail: 0, pending: 0 };

export function layoutStats(chars: readonly Characteristic[]): LayoutStats {
  const s = { ...EMPTY_STATS };
  for (const c of chars) {
    s.total++;
    if (c.verified) s.verified++;
    else if (c.read_state !== "ready") s.review++;
    if (c.is_critical) s.critical++;
    if (c.pass_fail === "Pass") s.pass++;
    else if (c.pass_fail === "Fail") s.fail++;
    else s.pending++;
  }
  return s;
}

export function addStats(a: LayoutStats, b: LayoutStats): LayoutStats {
  return {
    total: a.total + b.total,
    verified: a.verified + b.verified,
    critical: a.critical + b.critical,
    review: a.review + b.review,
    pass: a.pass + b.pass,
    fail: a.fail + b.fail,
    pending: a.pending + b.pending,
  };
}

export const percent = (part: number, whole: number) => (whole > 0 ? Math.round((part / whole) * 100) : 0);

export interface DiffCounts {
  unchanged: number;
  added: number;
  modified: number;
  removed: number;
}

/** Reads the counts a revision comparison stored (unchanged_count, added_count…). */
export function diffCounts(summary: unknown): DiffCounts {
  const record = summary && typeof summary === "object" ? (summary as Record<string, unknown>) : {};
  const n = (key: string) => {
    const v = Number(record[key]);
    return Number.isFinite(v) && v > 0 ? Math.round(v) : 0;
  };
  return { unchanged: n("unchanged_count"), added: n("added_count"), modified: n("modified_count"), removed: n("removed_count") };
}

/** Groups saved layouts by drawing, keeping the order they arrive in (newest first). */
export function groupByDrawing<T extends { drawing_name: string }>(layouts: readonly T[]): { drawing_name: string; layouts: T[] }[] {
  const groups = new Map<string, T[]>();
  for (const l of layouts) {
    const list = groups.get(l.drawing_name);
    if (list) list.push(l);
    else groups.set(l.drawing_name, [l]);
  }
  return [...groups].map(([drawing_name, list]) => ({ drawing_name, layouts: list }));
}
