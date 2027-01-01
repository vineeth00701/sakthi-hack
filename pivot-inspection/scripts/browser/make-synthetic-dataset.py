"""Creates SYNTHETIC drawings and a matching manifest for the browser test. Not real engineering drawings.

Usage: python3 scripts/browser/make-synthetic-dataset.py /tmp/pivot-e2e
Needs Pillow (pip install pillow). Writes <dir>/manifest.json and <dir>/drawings/*.png.
"""
import hashlib, json, os, sys
from PIL import Image, ImageDraw

out = sys.argv[1] if len(sys.argv) > 1 else "/tmp/pivot-e2e"
os.makedirs(os.path.join(out, "drawings"), exist_ok=True)
items = [("drw_a.png", "train"), ("drw_b.png", "val"), ("drw_c.png", "test")]
images = []
for name, split in items:
    im = Image.new("RGB", (800, 400), "white")
    d = ImageDraw.Draw(im)
    d.rectangle([100, 100, 260, 140], outline="black", width=2)
    d.text((120, 112), "25.0", fill="black")
    d.rectangle([400, 200, 560, 240], outline="black", width=2)
    d.text((420, 212), "M10", fill="black")
    path = os.path.join(out, "drawings", name)
    im.save(path)
    sha = hashlib.sha256(open(path, "rb").read()).hexdigest()
    images.append({"file": name, "width": 800, "height": 400, "sha256": sha, "split": split, "group_id": name})
json.dump({"images": images}, open(os.path.join(out, "manifest.json"), "w"), indent=2)
print(f"wrote {len(images)} synthetic drawings to {out}")
