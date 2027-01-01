// Records each Excel, PDF or JSON export in export_log. The record builder is pure;
// saving needs a signed-in user, and the database keeps each user's log private.
import { supabase } from "@/integrations/supabase/client";

import { layoutKey } from "./revision";
import { currentUser } from "./store";

export type ExportFormat = "Excel" | "PDF" | "JSON";

export interface ExportEvent {
  drawingName: string;
  drawingRevision: string;
  layoutRevision: string;
  /** True only for a released layout; an export of a draft is recorded as Draft. */
  released: boolean;
  format: ExportFormat;
}

export interface ExportRecord {
  drawing_name: string;
  layout_key: string;
  layout_revision: string;
  layout_status: "Draft" | "Released";
  export_format: ExportFormat;
}

/** Builds the row for export_log. Throws if the drawing has no name, since the log would be unusable. */
export function buildExportRecord(event: ExportEvent): ExportRecord {
  const drawing_name = event.drawingName.trim();
  if (!drawing_name) throw new Error("The export has no drawing name.");
  return {
    drawing_name,
    layout_key: layoutKey(event.drawingName, event.drawingRevision, event.layoutRevision),
    layout_revision: event.layoutRevision.trim(),
    layout_status: event.released ? "Released" : "Draft",
    export_format: event.format,
  };
}

/**
 * Saves the export record. Resolves to false when nobody is signed in, and throws when a
 * signed-in save fails, so the caller can tell the inspector the record was not kept.
 */
export async function recordExport(event: ExportEvent): Promise<boolean> {
  const user = await currentUser();
  if (!user) return false;
  const row = buildExportRecord(event);
  const { error } = await supabase.from("export_log").insert({ user_id: user.id, ...row });
  if (error)
    throw new Error("The report was created, but it could not be saved to the export log.");
  return true;
}
