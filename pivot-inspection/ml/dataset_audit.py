"""
PIVOT 3.0 dataset audit for the drawing images.

Reads the images only. It finds exact and near-duplicate drawings, checks whether each image is
large and readable enough to annotate, and assigns train/val/test splits by drawing group, so that
near-identical drawings never fall into two splits. It creates no labels and no accuracy figures.

Usage:
    python ml/dataset_audit.py --images "pivot-inspection/Test files" --out ml/dataset
"""

from __future__ import annotations

import argparse
import hashlib
import json
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

import numpy as np
from PIL import Image

SCHEMA_VERSION = 1
NEAR_DUPLICATE_BITS = 5  # Hamming distance at or below which two drawings count as near duplicates
MIN_SHORT_SIDE = 600  # pixels; below this small callouts are unlikely to be readable
BLANK_STD = 5.0  # grayscale standard deviation below which an image is treated as blank
SPLIT_RATIOS = {"train": 0.70, "val": 0.15, "test": 0.15}


def sha256_of(path: Path) -> str:
    digest = hashlib.sha256()
    with path.open("rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return digest.hexdigest()


def dhash(image: Image.Image) -> int:
    """64-bit difference hash: robust to resizing and mild compression, sensitive to layout."""
    gray = image.convert("L").resize((9, 8), Image.Resampling.LANCZOS)
    pixels = np.asarray(gray, dtype=np.int16)
    bits = (pixels[:, 1:] > pixels[:, :-1]).flatten()
    value = 0
    for bit in bits:
        value = (value << 1) | int(bit)
    return value


def hamming(a: int, b: int) -> int:
    return (a ^ b).bit_count()


def usability(image: Image.Image) -> str:
    """Classifies an image by whether it can plausibly be annotated. Says nothing about accuracy."""
    gray = np.asarray(image.convert("L"), dtype=np.float32)
    if gray.std() < BLANK_STD:
        return "blank_or_unreadable"
    if min(image.size) < MIN_SHORT_SIDE:
        return "low_resolution"
    return "usable_for_annotation"


def group_near_duplicates(hashes: dict[str, int]) -> dict[str, str]:
    """Union-find over near-duplicate pairs. Returns each file name mapped to its group's representative."""
    parent = {name: name for name in hashes}

    def find(name: str) -> str:
        while parent[name] != name:
            parent[name] = parent[parent[name]]
            name = parent[name]
        return name

    names = sorted(hashes)
    for i, a in enumerate(names):
        for b in names[i + 1 :]:
            if hamming(hashes[a], hashes[b]) <= NEAR_DUPLICATE_BITS:
                parent[find(b)] = find(a)
    return {name: find(name) for name in names}


def assign_splits(groups: dict[str, str], seed: int) -> dict[str, str]:
    """Deterministic split by group. Groups are ordered by a seeded hash, then cut by ratio."""
    representatives = sorted(set(groups.values()))
    ordered = sorted(
        representatives,
        key=lambda rep: hashlib.sha256(f"{seed}:{rep}".encode()).hexdigest(),
    )
    total = len(ordered)
    train_end = round(total * SPLIT_RATIOS["train"])
    val_end = train_end + round(total * SPLIT_RATIOS["val"])
    split_of_group = {}
    for index, rep in enumerate(ordered):
        if index < train_end:
            split_of_group[rep] = "train"
        elif index < val_end:
            split_of_group[rep] = "val"
        else:
            split_of_group[rep] = "test"
    return {name: split_of_group[rep] for name, rep in groups.items()}


def audit(images_dir: Path, seed: int) -> dict:
    files = sorted(p for p in images_dir.iterdir() if p.suffix.lower() in {".jpg", ".jpeg", ".png", ".tif", ".tiff"})
    records: dict[str, dict] = {}
    hashes: dict[str, int] = {}
    for path in files:
        with Image.open(path) as img:
            img.load()
            width, height = img.size
            state = usability(img)
            value = dhash(img)
        records[path.name] = {
            "file": path.name,
            "width": width,
            "height": height,
            "sha256": sha256_of(path),
            "dhash": f"{value:016x}",
            "usability": state,
        }
        hashes[path.name] = value

    exact_groups: dict[str, list[str]] = {}
    for name, rec in records.items():
        exact_groups.setdefault(rec["sha256"], []).append(name)
    exact_duplicates = [sorted(v) for v in exact_groups.values() if len(v) > 1]

    near_pairs = []
    names = sorted(hashes)
    for i, a in enumerate(names):
        for b in names[i + 1 :]:
            distance = hamming(hashes[a], hashes[b])
            if distance <= NEAR_DUPLICATE_BITS and records[a]["sha256"] != records[b]["sha256"]:
                near_pairs.append({"a": a, "b": b, "hamming": distance})

    groups = group_near_duplicates(hashes)
    splits = assign_splits(groups, seed)
    for name, rec in records.items():
        rec["group_id"] = groups[name]
        rec["split"] = splits[name]

    return {
        "schema_version": SCHEMA_VERSION,
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "generated_by": "ml/dataset_audit.py",
        "seed": seed,
        "source_dir": images_dir.as_posix(),
        "labels": {"read_by_this_audit": False, "status": "This audit reads images only. It does not read labels, so no accuracy metric is computed here."},
        "thresholds": {
            "near_duplicate_hamming": NEAR_DUPLICATE_BITS,
            "min_short_side_px": MIN_SHORT_SIDE,
            "blank_grayscale_std": BLANK_STD,
            "split_ratios": SPLIT_RATIOS,
        },
        "summary": {
            "images": len(records),
            "usability": dict(Counter(r["usability"] for r in records.values())),
            "exact_duplicate_groups": len(exact_duplicates),
            "near_duplicate_pairs": len(near_pairs),
            "drawing_groups": len(set(groups.values())),
            "split_images": dict(Counter(r["split"] for r in records.values())),
            "split_groups": {
                split: len({groups[n] for n, r in records.items() if r["split"] == split})
                for split in SPLIT_RATIOS
            },
            "class_balance": "not computable: no verified labels",
        },
        "exact_duplicates": exact_duplicates,
        "near_duplicate_pairs": near_pairs,
        "images": [records[name] for name in names],
    }


def write_report(manifest: dict, path: Path) -> None:
    s = manifest["summary"]
    lines = [
        "# Dataset audit: drawing images",
        "",
        f"Generated by `{manifest['generated_by']}` (seed {manifest['seed']}, schema {manifest['schema_version']}).",
        "",
        "## Labels",
        "",
        f"- {manifest['labels']['status']}",
        "- Class balance: not computable, because no labels exist.",
        "",
        "## Images",
        "",
        f"- Images audited: **{s['images']}**",
        "- Usability (for annotation, not accuracy):",
    ]
    for state, count in sorted(s["usability"].items()):
        lines.append(f"  - `{state}`: {count}")
    lines += [
        "",
        "## Duplicates and leakage",
        "",
        f"- Exact duplicate groups (same bytes): **{s['exact_duplicate_groups']}**",
        f"- Near-duplicate pairs (dHash Hamming ≤ {manifest['thresholds']['near_duplicate_hamming']}): **{s['near_duplicate_pairs']}**",
        f"- Drawing groups after merging near-duplicates: **{s['drawing_groups']}**",
        "",
    ]
    if manifest["exact_duplicates"]:
        lines.append("Exact duplicates:")
        lines += [f"- {', '.join(group)}" for group in manifest["exact_duplicates"]]
        lines.append("")
    if manifest["near_duplicate_pairs"]:
        lines.append("Near-duplicate pairs:")
        lines += [f"- {p['a']} ↔ {p['b']} (distance {p['hamming']})" for p in manifest["near_duplicate_pairs"]]
        lines.append("")
    lines += [
        "## Splits (by drawing group, so near-duplicates never cross splits)",
        "",
        f"- Images per split: {s['split_images']}",
        f"- Groups per split: {s['split_groups']}",
        "",
        "Splits are assigned now, but training and evaluation cannot run until verified labels exist.",
        "",
    ]
    path.write_text("\n".join(lines), encoding="utf-8")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--images", type=Path, required=True)
    parser.add_argument("--out", type=Path, required=True)
    parser.add_argument("--seed", type=int, default=20270102)
    args = parser.parse_args()
    args.out.mkdir(parents=True, exist_ok=True)
    manifest = audit(args.images, args.seed)
    (args.out / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    write_report(manifest, args.out / "audit_report.md")
    print(json.dumps(manifest["summary"], indent=2))


if __name__ == "__main__":
    main()
