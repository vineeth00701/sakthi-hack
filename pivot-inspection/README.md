# PIVOT 3.0

PIVOT is an engineering drawing inspection tool. It reads the dimensions on a drawing, places numbered balloons on it, builds an AS9102 Form 3 characteristic list, checks revisions against each other, and releases an inspection layout that cannot be changed afterwards.

## What it does

- **Upload** JPG, PNG, TIFF or PDF drawings. For a multi-page PDF, choose the page to inspect.
- **Read dimensions** with an AI reader (signed-in users only, because each read uses AI credits). Each reading gets a confidence score, and low-confidence readings are flagged for review.
- **Balloon** each characteristic automatically or by hand. Balloons can be moved, locked and undone.
- **Verify and release.** Each characteristic is verified by a person. A released layout is locked by the database.
- **Compare revisions.** Added, removed and modified items are listed, and the comparison is saved with its details.
- **Export** AS9102 Form 3 Excel, a ballooned PDF, or a JSON record. Exports are logged for signed-in users.
- **My History** lists saved layouts, comparisons and reports.

## Stack

- React 19, TanStack Start, TypeScript, Vite
- Supabase (PostgreSQL, authentication with Google, row-level security)
- Lovable AI Gateway for the drawing reader
- ExcelJS, jsPDF and pdf.js in the browser

## Getting started

Tested with Node.js 22 and npm 10.

```sh
cd pivot-inspection
npm ci
cp .env.example .env   # then fill in your own values
npm run dev
```

### Environment variables

See `.env.example`. Never commit `.env` or any key.

| Variable | Used by | Notes |
|---|---|---|
| `VITE_SUPABASE_URL` | Browser | Supabase project URL |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Browser | Publishable key only |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Server | Same values, for server functions |
| `LOVABLE_API_KEY` | Server only | Lovable AI Gateway. Never put this in browser code. |

## Checks

| Command | What it runs |
|---|---|
| `npm run build` | Production build |
| `npx tsc --noEmit` | TypeScript typecheck |
| `npm test` | Unit tests (`src/test/`) |
| `npm run lint` | ESLint, including Prettier formatting. The existing code has formatting errors that have not been fixed yet. |
| `python3 -m unittest ml/tests/test_dataset_audit.py` | Python tests for the dataset audit (synthetic images) |
| `python3 ml/dataset_audit.py --images "Test files" --out ml/dataset` | Regenerates the dataset manifest and audit report. Reads images only. |
| `SCRATCH_DB_URL=... sh tests/db/run.sh` | Database checks: row-level security, the release gate, the export log and comparison constraints. Run against a **fresh scratch database** whose name contains `test` or `scratch`. The script refuses any other name. |

## Database

- `drizzle/migrations/0000_create_inspection_layouts.sql`: layouts, comparison history, row-level security, and the release trigger. It is not idempotent, so run it once per database.
- `supabase/migrations/20270102021500_export_log_and_comparison_details.sql`: the export log and comparison details. It is additive and safe to re-run.

Released layouts are enforced by a database trigger, so no client can change them. Each user can read and write only their own rows.

## AI status

The only model in use is the Lovable-hosted vision model `openai/gpt-6-astra`, called from `src/lib/analyze.server.ts`. The code around it is rule-based.

**Accuracy has not been measured.** There are no verified labels for the drawings in `Test files/`, so no precision, recall, character error rate or dimension accuracy can be reported. `docs/AI_AUDIT.md` lists the findings and the data needed. `src/lib/pivot/evaluation.ts` scores predictions once verified labels exist. It refuses any label not marked verified.

The Python training pipeline in `ml/` has no trained weights in this repository. Training has not been run. See `ml/ANNOTATION_GUIDE.md`.

`ml/dataset/` holds the dataset audit for the 151 drawings: 148 usable for annotation, 0 exact or near duplicates, 151 drawing groups, and a drawing-level train/val/test split. It contains no labels.

## Project layout

```
src/
  lib/analyze.server.ts    AI reader (server only)
  lib/pivot/               metrology rules, balloons, exports, revisions, history, evaluation
  routes/                  sign-in, workspace, history, landing page
  integrations/supabase/   Supabase clients and generated types
supabase/migrations/       schema changes added after the initial migration
drizzle/migrations/        initial schema
tests/db/                  database behaviour checks
ml/                        training and evaluation scripts (not run)
docs/AI_AUDIT.md           AI audit and evaluation status
```

## Known limitations

- Drawing reading depends on the Lovable gateway and its credits. Without them, balloons can still be placed by hand.
- Multi-page PDFs are inspected one page at a time. Each page is a separate layout.
- Stored comparison details are saved but not yet shown in the interface.
- The lint run reports existing formatting errors in older files.
- Google sign-in has been checked only with a temporary test user. It has not been re-tested after the latest changes.
- Project history is synced with Lovable (see `AGENTS.md`). Coordinate merges with the Lovable editor.


## Evaluation

```
npx vitest run                          # unit tests
npx tsx scripts/evaluate-annotations.ts # scores verified labels; test split locked
```

Current state: no verified labels exist, so no accuracy is reported. See `docs/MODEL_EVALUATION.md`.

The annotation editor is at `/annotate`. It works on local files and does not need an account. Guide: `ml/ANNOTATION_GUIDE.md`.
