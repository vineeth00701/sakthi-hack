# PIVOT 3.0: AI audit and evaluation status

Audit of the code on `main` (commit b67feb9). Every claim below cites the file it came from.
"Measured" means computed from verified ground truth. Nothing in this document is measured yet.

## 1. What runs during a real inference

| Component | File | Type | Used in inference? |
|---|---|---|---|
| Drawing reader | `src/lib/analyze.server.ts` | Vision-language model through the Lovable AI Gateway, model `openai/gpt-6-astra`, strict JSON schema output | **Yes. The only model the app calls.** |
| Raw-to-typed conversion | `src/lib/pivot/detections.ts` | Rule-based: text cleaning, value normalisation, deduplication | Yes |
| Callout classification | `src/lib/pivot/parse.ts` (`classify`, `cleanText`, `parseSpecification`) | Rule-based regular expressions | Yes |
| Characteristic build, tool recommendation, review flag | `src/lib/pivot/parse.ts` (`buildCharacteristics`, `recommendTool`, `assess`) | Rule-based; ISO 2768-m tables | Yes |
| Quality and manufacturability scores | `src/lib/pivot/checks.ts` | Rule-based heuristics | Yes |
| Ballooning | `src/lib/pivot/balloons.ts` | Geometric placement, ink map | Yes (not an AI model) |
| Python YOLO and EasyOCR pipeline | `ml/` (scripts only) | Not included | **No.** No weights are in this repository. |

**Models loaded at runtime:** none locally. The browser and server run only the gateway call and rule code.

## 2. Findings

1. **One model, no fallback model.** If the gateway is unavailable, the app shows an error and the user places balloons by hand (`analyze.server.ts`, `explain()`). Nothing silently substitutes a weaker model. Good.
2. **Confidence is self-reported and not calibrated.** The reader returns a 0 to 1 `confidence` in its JSON. `parse.ts` flags any value below `REVIEW_CONFIDENCE = 0.8` for review. That 0.8 cutoff is a fixed constant, not derived from any labelled data.
3. **Deduplication is sound but untested against real drawings.** `detections.ts` merges items with the same text that overlap at IoU ≥ 0.65 or whose centres are within 1.5% of the drawing diagonal, keeping the higher-confidence copy. This is reasonable, but its thresholds have never been checked against labels.
4. **Text normalisation can hide a misread.** `normalise()` in `detections.ts` maps several lookalike symbols to Ø (`⌀ Φ φ ∅ ø`). This is correct for diameters but also turns any of those characters into Ø whatever the drawing intended. It is a known risk, not yet measured.
5. **Parser rules are tested, model output is not.** `src/test/pivot-rules.test.ts` covers the rule code with synthetic strings. Nothing tests the reader itself, because no labelled drawings exist.
6. **The ML folder describes a pipeline that is not in the repo.** `ml/classes.yaml` defines 12 classes; `ml/evaluate.py` computes detection, OCR and engineering metrics. Neither has been run: no labels, and no weights. The old YOLO weights are Git LFS pointers (`ml/ANNOTATION_GUIDE.md`).
7. **Old training CSV is not usable.** `ANNOTATION_GUIDE.md` records that `pivot/data/training_dataset.csv` contains noisy OCR pseudo-labels. Do not use it as ground truth.

## 3. Metric status

| Metric | Status | Reason |
|---|---|---|
| Object detection precision, recall, F1, mAP | **Not measurable** | No verified boxes for the 151 drawings in `Test files/` |
| CER, WER, exact match | **Not measurable** | No verified transcriptions |
| Dimension, tolerance, unit, GD&T accuracy | **Not measurable** | No verified engineering labels |
| Processing time per drawing | Not measured | No timing harness run against the live gateway |
| Confidence calibration | **Not measurable** | No verified labels to compare against |

## 4. What the harness does now

`src/lib/pivot/evaluation.ts` scores predictions against verified ground truth:

- `loadGroundTruth` rejects any entry not marked `verified: true`. One unverified entry rejects the whole file.
- `scoreDetections` gives precision, recall, F1, and counts of true positives, false positives and false negatives. Matching uses text equality plus IoU ≥ threshold, one match per ground-truth item. A missing denominator gives `null`, never 0 or 100.
- `scoreText` gives CER, WER and exact match, using character and word edit distance.

`src/test/evaluation.test.ts` tests the harness on synthetic fixtures. **Those tests check the harness, not the model.**

## 5. Data needed before any accuracy can be stated

1. Verified bounding boxes and text for the 151 drawings in `Test files/`, using the 12 classes in `ml/classes.yaml`. Draw the boxes around the text only.
2. Exact transcriptions and, for dimensions, verified nominal, tolerance and unit values.
3. A split by drawing (not by crop), so that near-identical drawings never fall in both training and test sets.
4. Who verifies the labels and how they are recorded, so the `verified: true` flag means something.

Until (1) and (2) exist, no precision, recall, CER or before/after comparison can be reported.

## 6. Not implemented, and why

- **Model training, YOLO recovery, VLM comparison and ensembles.** Each needs labels to judge whether it is better. Without them, any result would be unmeasured.
- **Confidence calibration, threshold tuning, preprocessing changes.** Each would change behaviour without evidence. The project rules prohibit lowering thresholds to raise counts.
- **AI performance dashboard.** Its numbers would all be "unavailable" today. Building it now would show empty metrics with no value.
- **Adaptive review routing beyond the existing 0.8 flag, self-verification layer, explainability panels.** Each depends on calibrated confidence and labelled failures, which do not exist yet.

## 7. Dataset audit (generated, `ml/dataset/`)

`ml/dataset_audit.py` reads the 151 images in `Test files/` and writes `ml/dataset/manifest.json` and `ml/dataset/audit_report.md`. It reads no labels and computes no accuracy. Tests: `ml/tests/test_dataset_audit.py` (11 tests, all passing).

| Check | Result |
|---|---|
| Images audited | 151 |
| Usable for annotation (short side ≥ 600 px, not blank) | 148 |
| Low resolution (short side < 600 px) | 3 |
| Exact duplicates (SHA-256) | 0 |
| Near duplicates (dHash Hamming ≤ 5) | 0 |
| Drawing groups | 151 |
| Split by drawing group (seed 20270102): train / val / test | 106 / 23 / 22 images |
| Verified labels | **0. No labels exist.** |
| Class balance | Not computable |

**Limits of these checks.** The duplicate check finds drawings that are identical or near-identical in layout. It would miss two different revisions of one drawing with small edits. Usability says whether an image can plausibly be annotated. It says nothing about how accurately the model reads it.

**Leakage.** Splits are assigned by drawing group, so any near-duplicate pair would always land in one split. No such pair exists in this set.

**Next step for measurement:** label the usable drawings in the train and val splits first, and tune on those only. Leave the test split untouched until the final evaluation, then run `ml/evaluate.py` and `src/lib/pivot/evaluation.ts` on it once.


## 8. Annotation workflow and split-aware evaluation

- Label schema, validation and YOLO export: `src/lib/pivot/annotations.ts`.
- Annotation editor rules (unverified by default, edits clear verification, suggestions kept apart, export of verified labels only): `src/lib/pivot/annotation-editor.ts`. UI: `src/components/AnnotationEditor.tsx`, route `/annotate`.
- Detection metrics (one-to-one matching, PR curves, AP50, AP50–95, per-class AP): `src/lib/pivot/detection-eval.ts`.
- Four separate layers (detection, OCR, extraction, end-to-end) with a locked test split: `src/lib/pivot/split-eval.ts`. Runner: `scripts/evaluate-annotations.ts`. Procedure and definitions: `docs/MODEL_EVALUATION.md`.
- Current result: 0 verified labels, so no accuracy is measured.
- Not done: reader preprocessing and prompt changes (each needs a measured before-and-after), alternative model benchmark, YOLO training. Each needs verified labels first.
