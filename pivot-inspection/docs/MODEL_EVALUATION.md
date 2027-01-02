# Model evaluation

How PIVOT measures its AI reader, what each number means, and what is not yet measured.

## Four separate evaluations

Each layer answers one question and is reported separately. A model can do well on one and poorly on another.

| Layer | Question | Matching condition | Metrics |
|---|---|---|---|
| 1. Object detection | Did the model find each annotation box, with the right class? | Class and box overlap (IoU). **Text is ignored.** | AP50, AP50–95, per-class AP, PR curve, FP and FN |
| 2. OCR recognition | Is the printed text read correctly? | Boxes matched in layer 1 | Exact-match rate, CER, WER |
| 3. Engineering extraction | Are nominal value, tolerances and unit right? | Boxes matched in layer 1 | Accuracy per field (`nominal`, `upper_tol`, `lower_tol`, `unit`) |
| 4. End-to-end inspection | Is the whole annotation right, as an inspector would use it? | Class, box, exact text, and every field the truth defines | Precision, recall, F1 |

Exact text is used only in layers 2 and 4. Layer 1 never requires it.

## Object detection (layer 1)

Implemented in `src/lib/pivot/detection-eval.ts`.

- **Matching.** Predictions of one class on one drawing are matched to truth boxes of that class on that drawing with IoU ≥ threshold. Predictions are visited from highest to lowest confidence. Each truth box is matched at most once (one-to-one).
- **Precision-recall curve.** Cumulative precision and recall over that confidence ranking. This is the confidence sweep: every prediction is a threshold point.
- **AP.** Area under the precision envelope (precision made non-increasing from the right), integrated over recall. This is the all-point method. Worked example in the unit tests: TP, FP, TP gives AP = 5/6.
- **AP50** uses IoU 0.50. **AP50–95** averages AP over IoU 0.50, 0.55, …, 0.95.
- **mAP** is the mean of per-class AP over classes with verified ground truth. Classes with no truth are listed and excluded. A class with truth and no predictions has AP 0.
- **Operating point.** Precision and recall at a stated confidence threshold (default 0.25), so a reported figure corresponds to a real setting.

Not yet implemented: per-drawing AP breakdowns, and confidence calibration (for example expected calibration error). These need verified labels to be meaningful.

## OCR (layer 2)

Exact-match rate, character error rate and word error rate (Levenshtein on characters and words), computed over boxes matched in layer 1. Implemented in `src/lib/pivot/evaluation.ts`.

## Engineering extraction (layer 3)

For each matched box, the predicted nominal, upper and lower tolerance, and unit are compared to the verified truth. A truth field that is `null` is not compared. A missing predicted field counts as wrong when the truth has a value.

## End-to-end (layer 4)

One-to-one greedy match, highest confidence first, requiring class, box overlap, exact text, and all defined extraction fields to agree. This is the strictest measure and the one an inspector would rely on.

## Rules

- Only `verified: true` labels are ground truth. AI suggestions and OCR output are never counted as truth, and are never exported as labels.
- Verification needs a named verifier and a timestamp. A label with a validation error cannot be verified.
- Train and validation are for development. Model selection uses validation only.
- The test split is **locked**. It is not scored unless the runner is given `--final`.

## Final evaluation procedure

Run once, after model selection is finished, on a frozen model and frozen settings:

1. Confirm every label in the test split is verified and passes validation: `npx tsx scripts/evaluate-annotations.ts` shows no errors.
2. Freeze the model, the predictions file and the evaluation settings. Record their hashes (the runner writes them to `ml/eval/report.json` under `inputs`).
3. Run `npx tsx scripts/evaluate-annotations.ts --final`. The report records `final: true`.
4. Commit `ml/eval/report.json` and `report.csv` with the model and settings they describe.
5. Do not re-run `--final` to choose between models. If the test split is used for tuning, it is no longer a held-out test set, and the result must be reported as such.

## Current results

No verified labels exist in the repository yet. The runner therefore reports no metrics. Its current output lists the blockers:

- Verified annotations: 0
- Train and validation: no ground truth, so every metric is undefined
- Test: locked

No accuracy, improvement or benchmark result is claimed anywhere in this repository.

## Blockers

1. **Verified labels** for the 148 usable drawings, starting with train and validation. The annotation editor (`/annotate`) records them; a person must check each one.
2. **Guidance for GD&T, datum, thread and surface-finish classes** in `ml/ANNOTATION_GUIDE.md`, so reviewers agree on boxes and text.
3. **Predictions** from the production reader on the labelled drawings, saved to `ml/eval/predictions.json`.
4. **Model candidates** for the benchmark. None has been run, so no latency, memory or cost figures exist.

Until these exist, no before-and-after comparison, model benchmark or training run is valid.
