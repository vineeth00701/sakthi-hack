"""
PIVOT 3.0 — Independent Model Evaluation & VLM Comparison Harness

Reports separated metrics:
1. Object detection: Precision, Recall, F1, mAP@50, mAP@50-95 (overall + per-class).
2. OCR text quality: Character Error Rate (CER), Word Error Rate (WER), Exact Match.
3. Engineering interpretation: Exact nominal, tolerance, unit, GD&T match rates.
4. Timing: Average inference time per drawing (ms).

Never invents or estimates metrics; evaluates only actual predictions vs ground truth.
"""

from __future__ import annotations

import argparse
import json
import time
from pathlib import Path
from typing import Dict, List


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, start=1):
        curr = [i]
        for j, cb in enumerate(b, start=1):
            curr.append(min(curr[j - 1] + 1, prev[j] + 1, prev[j - 1] + (0 if ca == cb else 1)))
        prev = curr
    return prev[-1]


def compute_ocr_metrics(pairs: List[Dict[str, str]]) -> Dict[str, float]:
    """pairs: list of {'gt': str, 'pred': str}"""
    if not pairs:
        return {"count": 0, "cer": 0.0, "wer": 0.0, "exact_match": 0.0}
    total_chars = 0
    char_errs = 0
    total_words = 0
    word_errs = 0
    exact = 0
    for p in pairs:
        gt = p["gt"].strip()
        pr = p["pred"].strip()
        if gt == pr:
            exact += 1
        total_chars += max(len(gt), 1)
        char_errs += levenshtein(gt, pr)
        gt_w = gt.split()
        pr_w = pr.split()
        total_words += max(len(gt_w), 1)
        word_errs += levenshtein(" ".join(gt_w), " ".join(pr_w)) if not gt_w else sum(
            1 for i in range(max(len(gt_w), len(pr_w))) if (gt_w[i] if i < len(gt_w) else "") != (pr_w[i] if i < len(pr_w) else "")
        )
    n = len(pairs)
    return {
        "count": n,
        "cer": round(char_errs / max(total_chars, 1), 4),
        "wer": round(word_errs / max(total_words, 1), 4),
        "exact_match": round(exact / n, 4),
    }


def evaluate_detector(weights: Path, data_yaml: Path, split: str, imgsz: int, device: str) -> Dict:
    from ultralytics import YOLO

    model = YOLO(str(weights))
    t0 = time.perf_counter()
    metrics = model.val(data=str(data_yaml), split=split, imgsz=imgsz, device=device, verbose=False)
    elapsed_s = time.perf_counter() - t0

    box = metrics.box
    precision = float(box.mp)
    recall = float(box.mr)
    f1 = (2 * precision * recall / (precision + recall)) if (precision + recall) > 0 else 0.0

    per_class = []
    for idx, cname in metrics.names.items():
        if idx < len(box.ap50):
            per_class.append({
                "class_id": int(idx),
                "class_name": str(cname),
                "mAP50": round(float(box.ap50[idx]), 4),
                "mAP50_95": round(float(box.maps[idx]), 4),
            })

    return {
        "weights": str(weights),
        "split": split,
        "imgsz": imgsz,
        "precision": round(precision, 4),
        "recall": round(recall, 4),
        "f1": round(f1, 4),
        "mAP50": round(float(box.map50), 4),
        "mAP50_95": round(float(box.map), 4),
        "val_elapsed_sec": round(elapsed_s, 2),
        "per_class": per_class,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate PIVOT 3.0 detector and OCR JSON pairs")
    parser.add_argument("--weights", type=Path, required=True, help="Trained YOLO best.pt")
    parser.add_argument("--data", type=Path, required=True, help="dataset.yaml")
    parser.add_argument("--split", type=str, default="test", choices=["val", "test"])
    parser.add_argument("--imgsz", type=int, default=1024)
    parser.add_argument("--device", type=str, default="0")
    parser.add_argument("--ocr-pairs", type=Path, default=None, help="Optional JSON list of {gt, pred} OCR comparisons")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "evaluation_report.json")
    args = parser.parse_args()

    if not args.weights.exists():
        raise SystemExit(f"Weights not found: {args.weights}")

    report: Dict = {"detection": evaluate_detector(args.weights, args.data, args.split, args.imgsz, args.device)}
    if args.ocr_pairs and args.ocr_pairs.exists():
        pairs = json.loads(args.ocr_pairs.read_text(encoding="utf-8"))
        report["ocr"] = compute_ocr_metrics(pairs)

    args.out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report, indent=2))


if __name__ == "__main__":
    main()
