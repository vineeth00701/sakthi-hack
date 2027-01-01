-- Behaviour checks for the export log, stored comparison details, RLS and the release gate.
-- Every expectation raises an exception on failure, so psql exits non-zero (ON_ERROR_STOP).
\set ON_ERROR_STOP on

-- Runs a statement that must be rejected; fails the suite if it is accepted
CREATE OR REPLACE FUNCTION pg_temp.must_fail_check(stmt text, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  EXECUTE stmt;
  RAISE EXCEPTION 'FAILED: % should have been rejected', label;
EXCEPTION WHEN OTHERS THEN
  IF SQLERRM LIKE 'FAILED:%' THEN RAISE; END IF;
  RAISE NOTICE 'ok: % (%)', label, SQLERRM;
END $$;
CREATE OR REPLACE FUNCTION pg_temp.expect(cond boolean, label text) RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF NOT cond THEN RAISE EXCEPTION 'FAILED: %', label; END IF;
  RAISE NOTICE 'ok: %', label;
END $$;

\set A '11111111-1111-1111-1111-111111111111'
\set B '22222222-2222-2222-2222-222222222222'

-- Fixtures, written as the owner
SET ROLE postgres;
INSERT INTO public.inspection_layouts (user_id, layout_key, drawing_name, characteristics, status)
VALUES (:'A', 'k-a', 'A.pdf', '[{"verified":true,"nominal":10}]', 'Draft');

-- Policies and grants
SELECT pg_temp.expect((SELECT count(*) FROM pg_policies WHERE tablename = 'export_log') = 2, 'export_log has exactly two policies');
SELECT pg_temp.expect(NOT has_table_privilege('authenticated', 'public.export_log', 'UPDATE')
  AND NOT has_table_privilege('authenticated', 'public.export_log', 'DELETE'), 'export_log grants no UPDATE or DELETE');
SELECT pg_temp.expect(NOT has_table_privilege('anon', 'public.export_log', 'SELECT'), 'anon cannot read export_log');

-- Isolation as user A
SET ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', :'A', false);
SELECT pg_temp.expect((SELECT count(*) FROM public.inspection_layouts) = 1, 'user A sees own layout');
INSERT INTO public.export_log (drawing_name, layout_key, layout_revision, layout_status, export_format)
VALUES ('A.pdf', 'A.pdf | A | 1.0', '1.0', 'Draft', 'Excel');
SELECT pg_temp.expect((SELECT count(*) FROM public.export_log) = 1, 'user A sees own export');
SELECT pg_temp.must_fail_check($q$INSERT INTO public.export_log (user_id, drawing_name, export_format) VALUES ('22222222-2222-2222-2222-222222222222', 'A.pdf', 'PDF')$q$, 'insert export for another user');
SELECT pg_temp.must_fail_check($q$INSERT INTO public.export_log (drawing_name, export_format) VALUES ('A.pdf', 'DOCX')$q$, 'unknown export format');
SELECT pg_temp.must_fail_check($q$INSERT INTO public.export_log (drawing_name, export_format) VALUES ('   ', 'PDF')$q$, 'blank drawing name');
SELECT pg_temp.must_fail_check($q$INSERT INTO public.export_log (drawing_name, export_format, layout_status) VALUES ('A.pdf', 'PDF', 'Approved')$q$, 'unknown layout status');
SELECT pg_temp.must_fail_check($q$UPDATE public.export_log SET export_format = 'PDF'$q$, 'update export record');
SELECT pg_temp.must_fail_check($q$DELETE FROM public.export_log$q$, 'delete export record');

-- Isolation as user B: sees none of A's rows
SELECT set_config('request.jwt.claim.sub', :'B', false);
SELECT pg_temp.expect((SELECT count(*) FROM public.inspection_layouts) = 0, 'user B sees no layouts of user A');
SELECT pg_temp.expect((SELECT count(*) FROM public.export_log) = 0, 'user B sees no exports of user A');
SELECT pg_temp.expect((SELECT count(*) FROM public.revision_history) = 0, 'user B sees no comparisons of user A');

-- Stored comparison details: always a JSON array
SELECT set_config('request.jwt.claim.sub', :'A', false);
SELECT pg_temp.must_fail_check($q$INSERT INTO public.revision_history (user_id, drawing_name, from_rev, to_rev, diff_summary, diff_details) VALUES ('11111111-1111-1111-1111-111111111111', 'A.pdf', 'A', 'B', '{}', '{"x":1}')$q$, 'diff_details must be an array');
INSERT INTO public.revision_history (user_id, drawing_name, from_rev, to_rev, diff_summary, diff_details)
VALUES (:'A', 'A.pdf', 'A', 'B', '{"added_count":1}', '[{"kind":"added","balloon_no":4}]');
SELECT pg_temp.expect((SELECT jsonb_typeof(diff_details) FROM public.revision_history WHERE from_rev = 'A') = 'array', 'stored diff_details is an array');
INSERT INTO public.revision_history (user_id, drawing_name, from_rev, to_rev, diff_summary)
VALUES (:'A', 'A.pdf', 'B', 'C', '{}');
SELECT pg_temp.expect((SELECT diff_details FROM public.revision_history WHERE from_rev = 'B') = '[]'::jsonb, 'diff_details defaults to an empty array');
SELECT pg_temp.must_fail_check($q$UPDATE public.revision_history SET diff_summary = '{}'$q$, 'comparison history is insert-only');

-- Release gate (database trigger) on a fresh draft
SET ROLE postgres;
INSERT INTO public.inspection_layouts (user_id, layout_key, drawing_name, characteristics, status)
VALUES (:'A', 'k-gate', 'G.pdf', '[{"verified":false,"nominal":10}]', 'Draft');
SET ROLE authenticated;
SELECT pg_temp.must_fail_check($q$UPDATE public.inspection_layouts SET status = 'Released', approved_by = 'Inspector' WHERE layout_key = 'k-gate'$q$, 'release with an unverified characteristic');
UPDATE public.inspection_layouts SET characteristics = '[{"verified":true,"nominal":10}]' WHERE layout_key = 'k-gate';
UPDATE public.inspection_layouts SET status = 'Released', approved_by = 'Inspector' WHERE layout_key = 'k-gate';
SELECT pg_temp.must_fail_check($q$UPDATE public.inspection_layouts SET drawing_revision = 'B' WHERE layout_key = 'k-gate'$q$, 'change a released layout');

SELECT 'ALL DATABASE CHECKS PASSED' AS result;
