# PIVOT 3.0 — Annotation & Model Training Workflow

## 1. Why training could not run automatically in this environment
- **No Python runtime installed** (only the Windows Store stub is present).
- **No NVIDIA GPU / CUDA** (`nvidia-smi` unavailable).
- **No ground-truth labels** exist for the 151 `.jpg` drawings in `Test files/` (avg resolution: **937 × 820 px**, 0 exact duplicates).
- **Old YOLO weights are Git LFS pointers**, not binaries:
  - `pivot/instance_yolo.pt` (134 B pointer → real 167 MB file)
  - `pivot/view_yolo.pt` (133 B pointer → real 52 MB file)
  - Remote verified: `https://github.com/vineeth00701/sakthi.git` (`git-lfs/3.7.1` is installed locally).
  - To recover the old weights outside the sandbox:
    ```bash
    cd pivot-inspection/pivot
    git lfs pull
    ```
- **Do NOT use `pivot/data/training_dataset.csv`** as ground truth — it contains noisy EasyOCR pseudo-labels (`Ã˜6X 03`, `R2X R1OO`, `tifex`).

## 2. Recommended Annotation Workflow
Use **Label Studio** (self-hosted, Apache 2.0) or **Roboflow** (verify license stays private for proprietary drawings):

1. Import the 151 drawings from `pivot-inspection/Test files/`.
2. Load the 12 canonical classes from [`ml/classes.yaml`](./classes.yaml):
   - `dimension_linear`, `dimension_diameter`, `dimension_radius`, `dimension_angular`, `dimension_chamfer`, `thread_callout`, `surface_finish`, `gdt_frame`, `datum_symbol`, `hole_modifier`, `view_region`, `detail_callout`.
3. Draw tight bounding boxes around **text callouts / frames only** (not extension lines or arrows).
4. Record exact ground-truth transcription in a sidecar JSON file (`ocr_gt.json`) for OCR evaluation (CER/WER/exact match).
5. Export labels in **YOLO format** (`<stem>.txt` with `class_id cx cy w h` normalized `[0..1]`).

## 3. Validate & Split (Leak-Free)
```bash
python ml/prepare_dataset.py --images "Test files" --labels path/to/yolo_labels --out ml/dataset --dry-run
python ml/prepare_dataset.py --images "Test files" --labels path/to/yolo_labels --out ml/dataset
```
This checks exact SHA-256 and perceptual dHash near-duplicates so revisions/scans never leak across `train / val / test` (70% / 15% / 15%).

## 4. Train (GPU recommended — local CUDA or Google Colab / Kaggle T4)
```bash
pip install -r ml/requirements-ml.txt
python ml/train_detector.py --data ml/dataset/dataset.yaml --model yolo11s.pt --epochs 120 --imgsz 1024 --batch 8 --device 0
```
Engineering-safe augmentations are locked in (`degrees=0`, `fliplr=0`, `flipud=0`, `mosaic=0`).

## 5. Evaluate on Independent Held-Out Test Split
```bash
python ml/evaluate.py --weights ml/runs/<run_name>/weights/best.pt --data ml/dataset/dataset.yaml --split test --imgsz 1024 --ocr-pairs path/to/ocr_pairs.json
```

## 6. Optional Inference Service (Only After Benchmark Proof)
```bash
set PIVOT_YOLO_WEIGHTS=ml/runs/<run_name>/weights/best.pt
uvicorn ml.inference_service:app --host 127.0.0.1 --port 8001
```
All metrology parsing, tolerance checking, and automated ballooning remain in TypeScript (`src/lib/pivot/`).


## Label record rules (enforced by `src/lib/pivot/annotations.ts`)

- Each record carries the drawing file name and its SHA-256. A record whose hash does not match the manifest is rejected.
- `bbox` is `[x1, y1, x2, y2]` in pixels of the original image. The box must lie inside the drawing.
- `text` is the exact printed text. Dimension classes should have `nominal` and `unit`. Copy a tolerance only when the drawing states it.
- Set `verified: true` only after a person has checked the label, with `verified_by` and `verified_at`.
- Never change a printed value to match a nominal value. If they differ, record the printed text and add a note.
- Classes are listed in `ANNOTATION_CLASSES`. Changing their order changes the YOLO class ids.

## Using the editor

1. Open `/annotate`. Load `ml/dataset/manifest.json` first. Files stay on your computer.
2. Open a drawing. Its file must match the manifest's name and SHA-256; otherwise it is refused.
3. Draw a box (D), choose its class, then enter the exact text and any nominal, tolerances and unit. Editing a verified label clears its verification.
4. Enter your name in "Verifier", then press Verify (V). Verification is refused if the label fails validation.
5. AI suggestions (loaded separately) are shown dashed. Accept one to make an unverified label, then check and verify it, or reject it.
6. Save a draft (Ctrl+S) to continue later. Load it again on the same manifest.
7. Export verified labels to `ml/labels/annotations.json`. Only verified labels are exported.

Checks that block verification: a box outside the drawing, a dimension without a nominal value, a nominal without a unit, an upper tolerance below the lower tolerance, or an empty verifier name.

Known limits: "Next unverified" points to the next drawing but does not open it automatically; the editor does not save to the database yet; browser behaviour has been checked by unit tests of its rules, not by an end-to-end browser test.
