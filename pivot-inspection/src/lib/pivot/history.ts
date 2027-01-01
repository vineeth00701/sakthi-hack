// Read-only loading for My History, plus re-creating a report from a saved
// layout with the same export code the workspace uses. Nothing here writes.
import { supabase } from "@/integrations/supabase/client";

import { renderBallooned } from "./balloons";
import { buildExcel, buildPdf, downloadBlob } from "./exports";
import { diffCounts, layoutStats, type DiffCounts, type LayoutStats } from "./history-stats";
import { recordExport } from "./export-log";
import { getLayout } from "./store";
import type { Characteristic } from "./types";

export interface HistoryLayout {
  layout_id: string;
  drawing_name: string;
  drawing_revision: string;
  layout_revision: string;
  status: string;
  approved_by: string | null;
  approval_timestamp: string | null;
  created_at: string;
  updated_at: string;
  quality_score: number | null;
  mfg_score: number | null;
  characteristics: Characteristic[];
  stats: LayoutStats;
}
export interface HistoryComparison {
  id: string;
  drawing_name: string;
  from_rev: string;
  to_rev: string;
  created_at: string;
  counts: DiffCounts;
}
export interface History {
  layouts: HistoryLayout[];
  /** True when there are more saved layouts than were loaded. */
  layoutsCapped: boolean;
  comparisons: HistoryComparison[];
  comparisonTotal: number;
}

// The drawing image inside summary is large, so only the two scores are read from it.
const LAYOUT_COLUMNS =
  "layout_key, drawing_name, drawing_revision, layout_revision, status, approved_by, approval_timestamp, created_at, updated_at, characteristics, quality_score:summary->quality_score, mfg_score:summary->mfg_score";
interface LayoutRow {
  layout_key: string;
  drawing_name: string;
  drawing_revision: string;
  layout_revision: string;
  status: string;
  approved_by: string | null;
  approval_timestamp: string | null;
  created_at: string;
  updated_at: string;
  characteristics: unknown;
  quality_score: unknown;
  mfg_score: unknown;
}
const PAGE = 50;
const MAX_PAGES = 10;
const score = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

async function loadLayouts(): Promise<{ layouts: HistoryLayout[]; capped: boolean }> {
  const layouts: HistoryLayout[] = [];
  for (let page = 0; page < MAX_PAGES; page++) {
    const { data, error } = await supabase
      .from("inspection_layouts")
      .select(LAYOUT_COLUMNS)
      .order("updated_at", { ascending: false })
      .order("id")
      .range(layouts.length, layouts.length + PAGE - 1);
    if (error) throw new Error("Your saved layouts could not be loaded.");
    const rows = (data ?? []) as unknown as LayoutRow[];
    for (const r of rows) {
      const characteristics = (Array.isArray(r.characteristics) ? r.characteristics : []) as Characteristic[];
      layouts.push({
        layout_id: r.layout_key,
        drawing_name: r.drawing_name,
        drawing_revision: r.drawing_revision,
        layout_revision: r.layout_revision,
        status: r.status,
        approved_by: r.approved_by,
        approval_timestamp: r.approval_timestamp,
        created_at: r.created_at,
        updated_at: r.updated_at,
        quality_score: score(r.quality_score),
        mfg_score: score(r.mfg_score),
        characteristics,
        stats: layoutStats(characteristics),
      });
    }
    if (rows.length < PAGE) return { layouts, capped: false };
  }
  return { layouts, capped: true };
}

export async function loadHistory(): Promise<History> {
  const [{ layouts, capped }, comparisons] = await Promise.all([
    loadLayouts(),
    supabase
      .from("revision_history")
      .select("id, drawing_name, from_rev, to_rev, diff_summary, created_at", { count: "exact" })
      .order("created_at", { ascending: false })
      .order("id")
      .limit(200),
  ]);
  if (comparisons.error) throw new Error("Your revision comparisons could not be loaded.");
  const rows = comparisons.data ?? [];
  return {
    layouts,
    layoutsCapped: capped,
    comparisons: rows.map((r) => ({
      id: r.id,
      drawing_name: r.drawing_name,
      from_rev: r.from_rev,
      to_rev: r.to_rev,
      created_at: r.created_at,
      counts: diffCounts(r.diff_summary),
    })),
    comparisonTotal: comparisons.count ?? rows.length,
  };
}

const loadImage = (src: string) =>
  new Promise<HTMLImageElement>((ok, no) => {
    const img = new Image();
    img.onload = () => ok(img);
    img.onerror = () => no(new Error("The saved drawing image could not be displayed."));
    img.src = src;
  });

export type ReportKind = "excel" | "pdf" | "json";

/** Builds a report from the saved layout, the way the workspace Export menu does, and records it in the export log. */
export async function exportSavedLayout(layoutId: string, kind: ReportKind): Promise<void> {
  const l = await getLayout(layoutId);
  const base = l.drawing_name.replace(/\.[^.]+$/, "");
  const released = l.status === "Released";
  const logged = { drawingName: l.drawing_name, drawingRevision: l.drawing_revision, layoutRevision: l.layout_revision, released };
  if (kind === "json") {
    const body = { drawing_name: l.drawing_name, drawing_revision: l.drawing_revision, layout_revision: l.layout_revision, status: l.status, characteristics: l.characteristics };
    downloadBlob(new Blob([JSON.stringify(body, null, 2)], { type: "application/json" }), `inspection_${base}.json`);
    await recordExport({ ...logged, format: "JSON" });
    return;
  }
  const input = {
    drawingName: l.drawing_name,
    drawingRevision: l.drawing_revision,
    layoutRevision: l.layout_revision,
    characteristics: l.characteristics,
    // Only a released layout is exported as approved
    approver: released ? l.approved_by : null,
  };
  if (kind === "excel") {
    downloadBlob(await buildExcel(input), `AS9102_Form3_${base}.xlsx`);
    await recordExport({ ...logged, format: "Excel" });
    return;
  }
  if (!l.summary.image_clean) throw new Error("This layout was saved without its drawing, so the PDF cannot be created.");
  const img = await loadImage(l.summary.image_clean);
  const balloonedImage = { dataUrl: renderBallooned(img, l.characteristics, l.summary.balloon_radius ?? 18), width: img.width, height: img.height };
  downloadBlob(await buildPdf({ ...input, balloonedImage }), `Inspection_Layout_${base}.pdf`);
  await recordExport({ ...logged, format: "PDF" });
}
