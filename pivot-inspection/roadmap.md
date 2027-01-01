# Current tasks
- [x] Premium landing page for engineering drawing inspection and automated ballooning, with the requested headline, supporting text, sample demonstration, technical capabilities, CTA and footer.
- [x] My History dashboard using saved layouts: drawings, characteristics, verification, failures, pending review and revision activity.
- [x] URL-backed history search, status/result filters, date ranges, detailed activity views and saved-report actions.
- [x] Workspace presentation refinements without changing drawing, balloon, AI, engineering, database or export behaviour.
- [x] Browser checks: upload, manual balloon placement/editing, AI sample read, checks, release blocking, revision comparison, release, history, all three exports, dark mode and phone layouts.
- [x] Export log: every Excel, PDF and JSON export is recorded per signed-in user (`export_log`, migration 20270102021500).
- [x] Stored comparison details: each added, removed and modified item is kept in `revision_history.diff_details`.
- [x] Multi-page PDFs: every page can be selected and analysed; each page keeps its own saved layout.
- [ ] Needs backend support: history for drawings never saved.
- [ ] Not checked: Google sign-in itself returning to the landing page (checked with a temporary test user).

# AI accuracy work
- [x] AI audit of every component that runs in inference (`docs/AI_AUDIT.md`).
- [x] Evaluation harness scoring detections, CER, WER and exact match against verified labels (`src/lib/pivot/evaluation.ts`).
- [x] Dataset audit of the 151 drawings: usability, duplicates, drawing-level split (`ml/dataset/`).
- [ ] Verified ground-truth labels for the usable drawings. Needed before any accuracy can be measured.
- [ ] Model comparison, transfer learning and training runs. Need labels first.
- [ ] AI performance dashboard. Needs measured data to show.
- [ ] Confidence calibration. Needs labels first.
- [ ] Browser end-to-end tests against a live Supabase project.


## Verified dataset and evaluation
- [x] Label schema, validation and YOLO export (`src/lib/pivot/annotations.ts`)
- [x] Split-aware scoring with locked test split and error lists (`src/lib/pivot/split-eval.ts`)
- [x] Evaluation runner writing JSON and CSV (`scripts/evaluate-annotations.ts`)
- [ ] Verified labels for train and val drawings (blocker, human annotation)
- [x] Annotation editor: zoom, pan, draw/move/resize boxes, keyboard shortcuts, verification, draft save/load (`/annotate`; needs browser testing)
- [ ] Editor: save annotations to the database (needs a schema change through Lovable)
- [x] Detection metrics: AP50, AP50–95, PR curves, per-class AP, four separate layers
- [ ] Baseline reader predictions and measured accuracy (needs labels)
- [ ] Model benchmark and YOLO training (needs labels)
