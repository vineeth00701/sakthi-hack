// Saved layouts and comparison history in Lovable Cloud. Each signed-in
// person sees only their own rows; the database locks released layouts.
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";

import { diffDetails, layoutKey, type RevisionDiff } from "./revision";
import type { Characteristic } from "./types";

export interface LayoutMeta {
  layout_id: string;
  drawing_name: string;
  drawing_revision: string;
  layout_revision: string;
  status: string;
  approved_by: string | null;
  updated_at: string;
}
export interface LayoutSummary {
  image_clean?: string;
  balloon_radius?: number;
  quality_score?: number | null;
  mfg_score?: number | null;
  quality?: unknown;
  manufacturability?: unknown;
  release_notes?: string;
  [key: string]: unknown;
}
export interface Layout extends LayoutMeta {
  characteristics: Characteristic[];
  summary: LayoutSummary;
}

const META = "layout_key, drawing_name, drawing_revision, layout_revision, status, approved_by, updated_at";
type MetaRow = {
  layout_key: string;
  drawing_name: string;
  drawing_revision: string;
  layout_revision: string;
  status: string;
  approved_by: string | null;
  updated_at: string;
};
const meta = (r: MetaRow): LayoutMeta => ({
  layout_id: r.layout_key,
  drawing_name: r.drawing_name,
  drawing_revision: r.drawing_revision,
  layout_revision: r.layout_revision,
  status: r.status,
  approved_by: r.approved_by,
  updated_at: r.updated_at,
});

export async function currentUser(): Promise<{ id: string; email: string } | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const user = data.session?.user;
    return user ? { id: user.id, email: user.email ?? "" } : null;
  } catch {
    return null;
  }
}

export async function listLayouts(): Promise<LayoutMeta[]> {
  const { data, error } = await supabase
    .from("inspection_layouts")
    .select(META)
    .order("updated_at", { ascending: false })
    .order("id")
    .limit(500);
  if (error) throw new Error("The saved layouts could not be loaded.");
  return data.map(meta);
}

export async function getLayout(layoutId: string): Promise<Layout> {
  const { data, error } = await supabase
    .from("inspection_layouts")
    .select(`${META}, characteristics, summary`)
    .eq("layout_key", layoutId)
    .limit(1)
    .maybeSingle();
  if (error) throw new Error("The layout could not be loaded.");
  if (!data) throw new Error("Layout not found.");
  return {
    ...meta(data),
    characteristics: (data.characteristics ?? []) as unknown as Characteristic[],
    summary: (data.summary ?? {}) as unknown as LayoutSummary,
  };
}

export interface SaveInput {
  drawing_name: string;
  drawing_revision: string;
  layout_revision: string;
  characteristics: Characteristic[];
  summary: LayoutSummary;
}

export async function saveLayout(input: SaveInput, status: "Draft" | "Released", approvedBy?: string): Promise<LayoutMeta> {
  const user = await currentUser();
  if (!user) throw new Error("Sign in to save layouts.");
  if (!input.drawing_name.trim() || !input.characteristics.length) throw new Error("There is nothing to save yet.");
  const { data, error } = await supabase
    .from("inspection_layouts")
    .upsert(
      {
        user_id: user.id,
        layout_key: layoutKey(input.drawing_name, input.drawing_revision, input.layout_revision),
        drawing_name: input.drawing_name,
        drawing_revision: input.drawing_revision,
        layout_revision: input.layout_revision,
        status,
        approved_by: status === "Released" ? (approvedBy ?? null) : null,
        characteristics: input.characteristics as unknown as NonNullable<Json>,
        summary: input.summary as unknown as NonNullable<Json>,
      },
      { onConflict: "user_id,layout_key" },
    )
    .select(META)
    .single();
  if (error) {
    // P0001 is raised by the database rules, with a message written for the inspector
    throw new Error(error.code === "P0001" ? error.message : "The layout could not be saved.");
  }
  return meta(data);
}

/**
 * Saves a revision comparison: the counts and every added, removed and changed item.
 * Resolves to false when nobody is signed in (nothing is saved); throws if the save fails.
 */
export async function logComparison(drawingName: string, fromRev: string, toRev: string, diff: RevisionDiff): Promise<boolean> {
  const user = await currentUser();
  if (!user) return false;
  const counts = {
    unchanged_count: diff.unchanged_count,
    added_count: diff.added_count,
    removed_count: diff.removed_count,
    modified_count: diff.modified_count,
  };
  const { error } = await supabase.from("revision_history").insert({
    user_id: user.id,
    drawing_name: drawingName,
    from_rev: fromRev,
    to_rev: toRev,
    diff_summary: counts,
    diff_details: diffDetails(diff) as unknown as NonNullable<Json>,
  });
  if (error) throw new Error("The revision comparison could not be saved.");
  return true;
}
