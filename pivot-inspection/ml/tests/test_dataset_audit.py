"""Tests for ml/dataset_audit.py. Synthetic images test the audit logic, not any model."""

import sys
import unittest
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import dataset_audit as da  # noqa: E402


def drawing(seed: int, size=(900, 700)) -> Image.Image:
    """A synthetic 'drawing': white page with seeded lines and text-like blocks."""
    rng = np.random.default_rng(seed)
    img = Image.new("L", size, 255)
    draw = ImageDraw.Draw(img)
    for _ in range(40):
        x, y = rng.integers(0, size[0] - 60), rng.integers(0, size[1] - 20)
        w, h = rng.integers(20, 60), rng.integers(6, 14)
        draw.rectangle([x, y, x + w, y + h], fill=int(rng.integers(0, 120)))
    return img


class Hashing(unittest.TestCase):
    def test_resized_copy_is_a_near_duplicate(self):
        original = drawing(1)
        copy = original.resize((450, 350))
        self.assertLessEqual(da.hamming(da.dhash(original), da.dhash(copy)), da.NEAR_DUPLICATE_BITS)

    def test_different_drawings_are_not_near_duplicates(self):
        distances = [da.hamming(da.dhash(drawing(1)), da.dhash(drawing(s))) for s in range(2, 8)]
        self.assertTrue(all(d > da.NEAR_DUPLICATE_BITS for d in distances), distances)

    def test_hamming_counts_differing_bits(self):
        self.assertEqual(da.hamming(0b1011, 0b0010), 2)


class Usability(unittest.TestCase):
    def test_blank_page_is_flagged_unreadable(self):
        self.assertEqual(da.usability(Image.new("L", (900, 700), 255)), "blank_or_unreadable")

    def test_small_drawing_is_flagged_low_resolution(self):
        self.assertEqual(da.usability(drawing(3, size=(400, 300))), "low_resolution")

    def test_large_drawing_is_usable(self):
        self.assertEqual(da.usability(drawing(3)), "usable_for_annotation")


class Grouping(unittest.TestCase):
    def test_near_duplicates_share_a_group(self):
        a = 0b1111_0000
        hashes = {"a.jpg": a, "b.jpg": a ^ 0b1, "c.jpg": a ^ 0b1111_1111_1111}
        groups = da.group_near_duplicates(hashes)
        self.assertEqual(groups["a.jpg"], groups["b.jpg"])
        self.assertNotEqual(groups["a.jpg"], groups["c.jpg"])


class Splits(unittest.TestCase):
    def setUp(self):
        # 20 drawings, two of them near-duplicates that must stay together
        self.groups = {f"d{i}.jpg": f"d{i}.jpg" for i in range(20)}
        self.groups["d19.jpg"] = "d0.jpg"

    def test_every_image_gets_a_split(self):
        splits = da.assign_splits(self.groups, seed=7)
        self.assertEqual(set(splits), set(self.groups))
        self.assertEqual(set(splits.values()), {"train", "val", "test"})

    def test_near_duplicates_never_cross_splits(self):
        splits = da.assign_splits(self.groups, seed=7)
        self.assertEqual(splits["d0.jpg"], splits["d19.jpg"])

    def test_same_seed_gives_same_split(self):
        self.assertEqual(da.assign_splits(self.groups, 7), da.assign_splits(self.groups, 7))

    def test_split_sizes_follow_the_ratios(self):
        # 19 groups (the two near-duplicates count as one): 70% train rounds to 13 groups
        splits = da.assign_splits(self.groups, seed=7)
        train_groups = {self.groups[n] for n, s in splits.items() if s == "train"}
        other_groups = {self.groups[n] for n, s in splits.items() if s != "train"}
        self.assertEqual(len(train_groups), 13)
        self.assertEqual(len(other_groups), 6)

if __name__ == "__main__":
    unittest.main()
