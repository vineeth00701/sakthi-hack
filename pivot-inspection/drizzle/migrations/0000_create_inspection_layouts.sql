CREATE TABLE public.inspection_layouts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  layout_key text NOT NULL,
  drawing_name text NOT NULL,
  drawing_revision text NOT NULL DEFAULT 'A',
  layout_revision text NOT NULL DEFAULT '1.0',
  status text NOT NULL DEFAULT 'Draft',
  approved_by text,
  approval_timestamp timestamptz,
  characteristics jsonb NOT NULL DEFAULT '[]'::jsonb,
  summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (user_id, layout_key)
);
CREATE INDEX inspection_layouts_user_updated_idx ON public.inspection_layouts (user_id, updated_at DESC);

GRANT SELECT, INSERT, UPDATE ON public.inspection_layouts TO authenticated;
GRANT ALL ON public.inspection_layouts TO service_role;
ALTER TABLE public.inspection_layouts ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own layouts" ON public.inspection_layouts
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Users create own layouts" ON public.inspection_layouts
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));
CREATE POLICY "Users update own layouts" ON public.inspection_layouts
  FOR UPDATE TO authenticated USING (user_id = (select auth.uid())) WITH CHECK (user_id = (select auth.uid()));

CREATE OR REPLACE FUNCTION public.enforce_layout_rules()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  pending int;
  empty_count int;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'Released' THEN
    RAISE EXCEPTION '% is released and cannot be changed. Use a new layout revision.', OLD.layout_key
      USING ERRCODE = 'P0001';
  END IF;
  IF btrim(NEW.drawing_name) = '' OR jsonb_typeof(NEW.characteristics) <> 'array' OR jsonb_array_length(NEW.characteristics) = 0 THEN
    RAISE EXCEPTION 'There is nothing to save yet.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status NOT IN ('Draft', 'Released') THEN
    RAISE EXCEPTION 'Unknown layout status.' USING ERRCODE = 'P0001';
  END IF;
  IF NEW.status = 'Released' THEN
    IF NEW.approved_by IS NULL OR btrim(NEW.approved_by) = '' THEN
      RAISE EXCEPTION 'Enter the inspector''s name to release the layout.' USING ERRCODE = 'P0001';
    END IF;
    SELECT count(*) INTO pending FROM jsonb_array_elements(NEW.characteristics) c
      WHERE coalesce(c->>'verified', 'false') <> 'true';
    IF pending > 0 THEN
      RAISE EXCEPTION '% characteristic(s) are not verified yet.', pending USING ERRCODE = 'P0001';
    END IF;
    SELECT count(*) INTO empty_count FROM jsonb_array_elements(NEW.characteristics) c
      WHERE (c->'nominal' IS NULL OR jsonb_typeof(c->'nominal') = 'null') AND btrim(coalesce(c->>'notes', '')) = '';
    IF empty_count > 0 THEN
      RAISE EXCEPTION 'No value or note entered for % balloon(s).', empty_count USING ERRCODE = 'P0001';
    END IF;
    NEW.approved_by := btrim(NEW.approved_by);
    NEW.approval_timestamp := now();
  ELSE
    NEW.approved_by := NULL;
    NEW.approval_timestamp := NULL;
  END IF;
  IF TG_OP = 'UPDATE' THEN
    NEW.created_at := OLD.created_at;
    NEW.user_id := OLD.user_id;
  END IF;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

CREATE TRIGGER inspection_layouts_rules
  BEFORE INSERT OR UPDATE ON public.inspection_layouts
  FOR EACH ROW EXECUTE FUNCTION public.enforce_layout_rules();

CREATE TABLE public.revision_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid(),
  drawing_name text NOT NULL,
  from_rev text NOT NULL DEFAULT '',
  to_rev text NOT NULL DEFAULT '',
  diff_summary jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX revision_history_user_created_idx ON public.revision_history (user_id, created_at DESC);

GRANT SELECT, INSERT ON public.revision_history TO authenticated;
GRANT ALL ON public.revision_history TO service_role;
ALTER TABLE public.revision_history ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users read own revision history" ON public.revision_history
  FOR SELECT TO authenticated USING (user_id = (select auth.uid()));
CREATE POLICY "Users add own revision history" ON public.revision_history
  FOR INSERT TO authenticated WITH CHECK (user_id = (select auth.uid()));