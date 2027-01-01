-- PIVOT 3.0: backend for two pending roadmap items.
--   1. Export log: every Excel, PDF or JSON export is recorded per signed-in user.
--   2. Stored comparison details: revision comparisons keep their per-item diff,
--      not only the counts in diff_summary.
--
-- Forward-only and additive. Existing rows, policies and the release trigger on
-- inspection_layouts are not changed. Nothing is dropped or rewritten.
--
-- Rollback (manual, only if needed):
--   DROP TABLE IF EXISTS public.export_log;
--   ALTER TABLE public.revision_history DROP COLUMN IF EXISTS diff_details;

-- 1. Stored comparison details
ALTER TABLE public.revision_history
  ADD COLUMN IF NOT EXISTS diff_details jsonb NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.revision_history
  DROP CONSTRAINT IF EXISTS revision_history_diff_details_is_array;
ALTER TABLE public.revision_history
  ADD CONSTRAINT revision_history_diff_details_is_array
  CHECK (jsonb_typeof(diff_details) = 'array');

-- 2. Export log
CREATE TABLE IF NOT EXISTS public.export_log (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  drawing_name text NOT NULL CHECK (btrim(drawing_name) <> ''),
  layout_key text,
  layout_revision text NOT NULL DEFAULT '',
  layout_status text NOT NULL DEFAULT 'Draft' CHECK (layout_status IN ('Draft', 'Released')),
  export_format text NOT NULL CHECK (export_format IN ('Excel', 'PDF', 'JSON')),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS export_log_user_created_idx
  ON public.export_log (user_id, created_at DESC);

GRANT SELECT, INSERT ON public.export_log TO authenticated;
GRANT ALL ON public.export_log TO service_role;

ALTER TABLE public.export_log ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users read own export log" ON public.export_log;
CREATE POLICY "Users read own export log" ON public.export_log
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));

DROP POLICY IF EXISTS "Users add own export log" ON public.export_log;
CREATE POLICY "Users add own export log" ON public.export_log
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));

-- Export records are append-only for the user: no UPDATE or DELETE policy or grant.
