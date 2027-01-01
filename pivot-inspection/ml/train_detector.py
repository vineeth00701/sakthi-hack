"""
PIVOT 3.0 — Reproducible Engineering Drawing Detector Training Script

Uses Ultralytics YOLO transfer learning with augmentations specifically
constrained for 2D mechanical engineering drawings:
- NO horizontal/vertical flips (would mirror text, Ø, R, ±, arrowheads).
- NO large rotations (engineering text is primarily 0° or 90°).
- High input resolution (imgsz=1024 default, matching the 811–990 x 417–1350 px
  resolution verified across the 151 local drawings).
- Saves best checkpoint, training logs, and versioned metadata JSON.

Example (local GPU or Google Colab/Kaggle T4):
  python ml/train_detector.py --data ml/dataset/dataset.yaml --model yolo11s.pt --epochs 120 --imgsz 1024
"""

from __future__ import annotations

import argparse
import json
from datetime import datetime, timezone
from pathlib import Path

from ultralytics import YOLO


def main() -> None:
    parser = argparse.ArgumentParser(description="Train PIVOT 3.0 engineering drawing detector")
    parser.add_argument("--data", type=Path, required=True, help="Path to dataset.yaml produced by prepare_dataset.py")
    parser.add_argument("--model", type=str, default="yolo11s.pt", help="Base pretrained checkpoint (transfer learning)")
    parser.add_argument("--epochs", type=int, default=120)
    parser.add_argument("--imgsz", type=int, default=1024)
    parser.add_argument("--batch", type=int, default=8)
    parser.add_argument("--patience", type=int, default=25)
    parser.add_argument("--lr0", type=float, default=0.001)
    parser.add_argument("--device", type=str, default="0", help="'0' for GPU, 'cpu' for CPU")
    parser.add_argument("--project", type=Path, default=Path(__file__).parent / "runs")
    parser.add_argument("--name", type=str, default="")
    parser.add_argument("--seed", type=int, default=42)
    args = parser.parse_args()

    if not args.data.exists():
        raise SystemExit(f"dataset.yaml not found at {args.data}. Run prepare_dataset.py first.")

    run_name = args.name or f"pivot3_{Path(args.model).stem}_{datetime.now(timezone.utc).strftime('%Y%m%d_%H%M%S')}"
    model = YOLO(args.model)

    results = model.train(
        data=str(args.data.resolve()),
        epochs=args.epochs,
        imgsz=args.imgsz,
        batch=args.batch,
        patience=args.patience,
        optimizer="AdamW",
        lr0=args.lr0,
        lrf=0.01,
        cos_lr=True,
        weight_decay=0.0005,
        # Engineering-safe augmentations ONLY:
        degrees=0.0,
        translate=0.05,
        scale=0.15,
        shear=0.0,
        perspective=0.0,
        flipud=0.0,
        fliplr=0.0,
        mosaic=0.0,
        mixup=0.0,
        hsv_h=0.0,
        hsv_s=0.05,
        hsv_v=0.15,
        seed=args.seed,
        deterministic=True,
        device=args.device,
        project=str(args.project.resolve()),
        name=run_name,
        save=True,
        plots=True,
        val=True,
    )

    run_dir = Path(results.save_dir)
    best_pt = run_dir / "weights" / "best.pt"
    meta = {
        "run_name": run_name,
        "timestamp_utc": datetime.now(timezone.utc).isoformat(),
        "base_model": args.model,
        "dataset_yaml": str(args.data.resolve()),
        "imgsz": args.imgsz,
        "epochs": args.epochs,
        "batch": args.batch,
        "seed": args.seed,
        "best_weights": str(best_pt),
        "best_weights_exists": best_pt.exists(),
    }
    (run_dir / "pivot_run_metadata.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"\nTraining complete. Best weights: {best_pt}")


if __name__ == "__main__":
    main()
