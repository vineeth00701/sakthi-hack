"""
PIVOT 3.0 — Optional Python Inference Microservice (FastAPI)

ONLY deploy this service after `ml/evaluate.py` proves measurable improvement
over the existing Lovable AI Gateway reader (`src/lib/analyze.server.ts`).

Returns detections using the exact normalized [0..1000] bbox schema already
consumed by `src/lib/pivot/detections.ts`. Never makes engineering tolerance
decisions — all metrology parsing stays in TypeScript (`src/lib/pivot/parse.ts`).
"""

from __future__ import annotations

import io
import os
import time
from pathlib import Path
from typing import Dict, List, Optional

from fastapi import FastAPI, File, HTTPException, UploadFile
from PIL import Image

MODEL_PATH = Path(os.environ.get("PIVOT_YOLO_WEIGHTS", "ml/runs/latest/weights/best.pt"))
CONF_THRESHOLD = float(os.environ.get("PIVOT_CONF_THRESHOLD", "0.25"))
IMGSZ = int(os.environ.get("PIVOT_IMGSZ", "1024"))

app = FastAPI(title="PIVOT 3.0 Detector Service", version="0.1.0")
_MODEL = None


def _load_model():
    global _MODEL
    if _MODEL is not None:
        return _MODEL
    if not MODEL_PATH.exists():
        return None
    from ultralytics import YOLO

    _MODEL = YOLO(str(MODEL_PATH))
    return _MODEL


@app.get("/health")
def health() -> Dict:
    model_ready = MODEL_PATH.exists()
    return {
        "status": "ok" if model_ready else "weights_missing",
        "model_path": str(MODEL_PATH),
        "weights_loaded": _MODEL is not None,
    }


@app.post("/detect")
async def detect(file: UploadFile = File(...), conf: Optional[float] = None) -> Dict:
    model = _load_model()
    if model is None:
        raise HTTPException(
            status_code=503,
            detail=f"Trained weights not found at '{MODEL_PATH}'. Train a model with ml/train_detector.py first.",
        )

    raw = await file.read()
    try:
        img = Image.open(io.BytesIO(raw)).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Invalid image upload: {exc}") from exc

    w, h = img.size
    t0 = time.perf_counter()
    results = model.predict(img, imgsz=IMGSZ, conf=conf if conf is not None else CONF_THRESHOLD, verbose=False)
    elapsed_ms = round((time.perf_counter() - t0) * 1000, 1)

    items: List[Dict] = []
    if results and results[0].boxes is not None:
        for box in results[0].boxes:
            x1, y1, x2, y2 = box.xyxy[0].tolist()
            cls_id = int(box.cls[0])
            cls_name = str(model.names.get(cls_id, cls_id))
            score = float(box.conf[0])
            category = "gdt" if "gdt" in cls_name else ("surface_finish" if "surface" in cls_name else "dimension")
            items.append({
                "class_name": cls_name,
                "category": category,
                "box": [
                    round((x1 / w) * 1000, 2),
                    round((y1 / h) * 1000, 2),
                    round((x2 / w) * 1000, 2),
                    round((y2 / h) * 1000, 2),
                ],
                "confidence": round(score, 4),
            })

    return {
        "image_size": {"width": w, "height": h},
        "inference_ms": elapsed_ms,
        "count": len(items),
        "items": items,
    }
