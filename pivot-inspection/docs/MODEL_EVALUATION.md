# Model evaluation

This file describes how PIVOT measures its AI reader and what the current numbers mean.

## What is implemented

- `src/lib/pivot/annotations.ts`: the label schema (drawing id and SHA-256, class, exact text, pixel box, nominal value, tolerances, unit, verification fields). Validation rejects structural errors and warns about questionable values. Validation never edits a label.
- `src/lib/pivot/split-eval.ts`: split-aware scoring. A prediction matches a truth item only when drawing, class, exact text and IoU ≥ 0.5 agree, one to one, highest confidence first. It reports precision, recall and F1 overall and per class, the false positives and false negatives with their drawing ids and boxes, and text accuracy (CER, WER, exact match) for matched pairs.
- `scripts/evaluate-annotations.ts`: reads `ml/dataset/manifest.json`, `ml/labels/annotations.json` and optional `ml/eval/predictions.json`, then writes `ml/eval/report.json` and `report.csv`.
- YOLO export: verified labels only, normalised centre/size, class ids in the order of `ANNOTATION_CLASSES`.

## Rules

- Only `verified: true` labels count as ground truth. AI-generated or OCR output is stored with `verified: false` and is never promoted automatically.
- Verification needs a named reviewer and a time. A label that fails validation is not used.
- Train and val are scored for development. Tuning uses val only.
- The test split is locked. `--final` scores it, and it should be run once for the final report. Repeated test runs while tuning would leak test information.
- mAP is not computed. Predictions carry one confidence per box, so a precision-recall curve over thresholds is not defined yet.

## Current results

No verified labels exist in the repository. The report therefore contains no accuracy figures. Running the command today gives:

- Verified annotations: 0
- train and val: no ground truth, so precision and recall are undefined
- test: locked

## Blockers

1. Verified labels for the 148 usable drawings (train and val first).
2. Agreed definitions for GD&T, datum and surface-finish classes, which need reviewer guidance in `ml/ANNOTATION_GUIDE.md`.
3. Predictions from the production reader on the labelled drawings, saved to `ml/eval/predictions.json`.

Until these exist, no before-and-after comparison, model benchmark or training run is valid.
