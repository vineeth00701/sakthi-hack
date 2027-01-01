"""
PIVOT 3.0 — Dataset Validator & Leak-Free Splitter

Validates manually annotated YOLO datasets before training:
- Checks image integrity and resolution.
- Detects exact SHA-256 duplicates and optional near-duplicates (dHash) to prevent data leakage.
- Validates YOLO label format: `class_id cx cy w h` in [0, 1].
- Reports class distribution and imbalance warnings.
- Splits deterministically into train / val / independent held-out test sets.

Never uses the old noisy `pivot/data/training_dataset.csv` as ground truth.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import random
import shutil
from collections import Counter
from pathlib import Path
from typing import Dict, List, Tuple

import yaml
from PIL import Image

IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".tif", ".tiff"}


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def dhash(image: Image.Image, hash_size: int = 8) -> int:
    """Simple difference hash for near-duplicate scan detection."""
    gray = image.convert("L").resize((hash_size + 1, hash_size), Image.Resampling.LANCZOS)
    pixels = list(gray.getdata())
    bits = 0
    for row in range(hash_size):
        for col in range(hash_size):
            left = pixels[row * (hash_size + 1) + col]
            right = pixels[row * (hash_size + 1) + col + 1]
            bits = (bits << 1) | (1 if left > right else 0)
    return bits


def hamming(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def validate_yolo_label(label_path: Path, num_classes: int) -> Tuple[List[int], List[str]]:
    errors: List[str] = []
    class_ids: List[int] = []
    if not label_path.exists():
        return class_ids, [f"Missing label file: {label_path.name}"]

    lines = [ln.strip() for ln in label_path.read_text(encoding="utf-8").splitlines() if ln.strip()]
    for idx, line in enumerate(lines, start=1):
        parts = line.split()
        if len(parts) != 5:
            errors.append(f"{label_path.name}:{idx} expected 5 columns, got {len(parts)}")
            continue
        try:
            cid = int(parts[0])
            cx, cy, w, h = map(float, parts[1:])
        except ValueError:
            errors.append(f"{label_path.name}:{idx} non-numeric token")
            continue
        if not (0 <= cid < num_classes):
            errors.append(f"{label_path.name}:{idx} class_id {cid} out of range [0, {num_classes - 1}]")
        if not (0.0 <= cx <= 1.0 and 0.0 <= cy <= 1.0 and 0.0 < w <= 1.0 and 0.0 < h <= 1.0):
            errors.append(f"{label_path.name}:{idx} bbox out of normalized range: {cx},{cy},{w},{h}")
        class_ids.append(cid)
    return class_ids, errors


def group_near_duplicates(records: List[Dict], max_dist: int = 4) -> List[List[Dict]]:
    """Groups exact or near-duplicate drawings so they stay in the same split."""
    groups: List[List[Dict]] = []
    for rec in records:
        placed = False
        for grp in groups:
            if any(rec["sha256"] == other["sha256"] or hamming(rec["dhash"], other["dhash"]) <= max_dist for other in grp):
                grp.append(rec)
                placed = True
                break
        if not placed:
            groups.append([rec])
    return groups


def main() -> None:
    parser = argparse.ArgumentParser(description="Validate and split PIVOT 3.0 YOLO dataset")
    parser.add_argument("--images", type=Path, required=True, help="Directory of annotated images")
    parser.add_argument("--labels", type=Path, required=True, help="Directory of matching YOLO .txt labels")
    parser.add_argument("--classes", type=Path, default=Path(__file__).parent / "classes.yaml")
    parser.add_argument("--out", type=Path, default=Path(__file__).parent / "dataset")
    parser.add_argument("--train-ratio", type=float, default=0.70)
    parser.add_argument("--val-ratio", type=float, default=0.15)
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--dry-run", action="store_true", help="Validate only without copying files")
    args = parser.parse_args()

    schema = yaml.safe_load(args.classes.read_text(encoding="utf-8"))
    names: Dict[int, str] = {int(k): str(v) for k, v in schema["names"].items()}
    num_classes = len(names)

    images = sorted(p for p in args.images.iterdir() if p.is_file() and p.suffix.lower() in IMAGE_EXTS)
    if not images:
        raise SystemExit(f"No images found in {args.images}")

    records: List[Dict] = []
    all_errors: List[str] = []
    class_counts: Counter = Counter()

    for img_path in images:
        lbl_path = args.labels / f"{img_path.stem}.txt"
        try:
            with Image.open(img_path) as im:
                im.verify()
            with Image.open(img_path) as im:
                w, h = im.size
                dh = dhash(im)
        except Exception as exc:
            all_errors.append(f"Corrupt image {img_path.name}: {exc}")
            continue

        cids, errs = validate_yolo_label(lbl_path, num_classes)
        all_errors.extend(errs)
        if errs:
            continue
        class_counts.update(cids)
        records.append({
            "image": img_path,
            "label": lbl_path,
            "width": w,
            "height": h,
            "sha256": sha256_file(img_path),
            "dhash": dh,
            "boxes": len(cids),
        })

    print(f"Scanned images: {len(images)} | Valid labeled: {len(records)} | Errors: {len(all_errors)}")
    if all_errors:
        print("\nValidation errors (first 20):")
        for e in all_errors[:20]:
            print(f"  - {e}")

    print("\nClass distribution:")
    for cid in sorted(names):
        cnt = class_counts.get(cid, 0)
        warn = "  [UNDERREPRESENTED]" if cnt < 20 else ""
        print(f"  {cid:2d} {names[cid]:22s}: {cnt}{warn}")

    if not records:
        raise SystemExit("No valid image/label pairs found. Annotate drawings before splitting.")

    groups = group_near_duplicates(records)
    rng = random.Random(args.seed)
    rng.shuffle(groups)

    total = len(records)
    train_target = int(total * args.train_ratio)
    val_target = int(total * args.val_ratio)
    splits: Dict[str, List[Dict]] = {"train": [], "val": [], "test": []}

    for grp in groups:
        if len(splits["train"]) < train_target:
            splits["train"].extend(grp)
        elif len(splits["val"]) < val_target:
            splits["val"].extend(grp)
        else:
            splits["test"].extend(grp)

    print(f"\nLeak-free group count: {len(groups)} (from {total} drawings)")
    for name, items in splits.items():
        print(f"  {name:5s}: {len(items)} images, {sum(x['boxes'] for x in items)} boxes")

    if args.dry_run:
        print("\nDry run complete; no files written.")
        return

    for split_name, items in splits.items():
        img_out = args.out / "images" / split_name
        lbl_out = args.out / "labels" / split_name
        img_out.mkdir(parents=True, exist_ok=True)
        lbl_out.mkdir(parents=True, exist_ok=True)
        for rec in items:
            shutil.copy2(rec["image"], img_out / rec["image"].name)
            shutil.copy2(rec["label"], lbl_out / rec["label"].name)

    dataset_yaml = {
        "path": str(args.out.resolve()),
        "train": "images/train",
        "val": "images/val",
        "test": "images/test",
        "names": names,
    }
    (args.out / "dataset.yaml").write_text(yaml.safe_dump(dataset_yaml, sort_keys=False), encoding="utf-8")

    manifest = {
        "seed": args.seed,
        "total_images": total,
        "groups": len(groups),
        "class_counts": {names[k]: class_counts.get(k, 0) for k in sorted(names)},
        "splits": {k: [x["image"].name for x in v] for k, v in splits.items()},
    }
    (args.out / "split_manifest.json").write_text(json.dumps(manifest, indent=2), encoding="utf-8")
    print(f"\nDataset written to {args.out.resolve()}")


if __name__ == "__main__":
    main()
