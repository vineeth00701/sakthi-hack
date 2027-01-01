// Turns the AI reader's raw callouts into typed detections in image pixels.
import { classify, cleanText } from "./parse";
import type { Detection } from "./types";

export interface RawCallout {
  text: string;
  category: "dimension" | "gdt" | "surface_finish";
  box: [number, number, number, number];
  confidence: number;
}

const normalise = (t: string) =>
  t
    .replace(/[⌀Φφ∅ø]/g, "Ø")
    .replace(/×/g, "X")
    .replace(/[−–—]/g, "-")
    .replace(/[˚º]/g, "°")
    .replace(/μ/g, "µ")
    .replace(/\s*\+\/-\s*/g, " ±");

function iou(a: [number, number, number, number], b: [number, number, number, number]): number {
  const x1 = Math.max(a[0], b[0]);
  const y1 = Math.max(a[1], b[1]);
  const x2 = Math.min(a[2], b[2]);
  const y2 = Math.min(a[3], b[3]);
  const inter = Math.max(0, x2 - x1) * Math.max(0, y2 - y1);
  if (inter === 0) return 0;
  const areaA = Math.max(0, a[2] - a[0]) * Math.max(0, a[3] - a[1]);
  const areaB = Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  return inter / Math.max(areaA + areaB - inter, 1);
}

export function toDetections(items: RawCallout[], width: number, height: number): Detection[] {
  const found: Detection[] = [];
  const diag = Math.hypot(width, height) || 1;
  for (const item of items) {
    const value = cleanText(normalise(item.text));
    const kind = classify(value);
    // Text that is not a valid callout is left out rather than reported as a value
    let type: string | null = kind;
    if (!type && item.category === "gdt") type = "GD&T";
    if (!type && item.category === "surface_finish") type = "SurfaceFinish";
    if (!type) continue;
    const [x1, y1, x2, y2] = item.box;
    const bbox: [number, number, number, number] = [
      Math.round((x1 / 1000) * width),
      Math.round((y1 / 1000) * height),
      Math.round((x2 / 1000) * width),
      Math.round((y2 / 1000) * height),
    ];
    const cx = (bbox[0] + bbox[2]) / 2;
    const cy = (bbox[1] + bbox[3]) / 2;
    const dupIdx = found.findIndex((existing) => {
      if (existing.value !== value) return false;
      const ex = (existing.bbox[0] + existing.bbox[2]) / 2;
      const ey = (existing.bbox[1] + existing.bbox[3]) / 2;
      return iou(existing.bbox, bbox) >= 0.65 || Math.hypot(cx - ex, cy - ey) / diag < 0.015;
    });
    if (dupIdx >= 0) {
      const existing = found[dupIdx];
      if (existing && item.confidence > existing.confidence) {
        found[dupIdx] = { type, value, confidence: item.confidence, bbox, source: "ai" };
      }
      continue;
    }
    found.push({ type, value, confidence: item.confidence, bbox, source: "ai" });
  }
  // Reading order: top to bottom in bands, then left to right
  const band = Math.max(height * 0.05, 1);
  return found.sort(
    (a, b) => Math.round(a.bbox[1] / band) - Math.round(b.bbox[1] / band) || a.bbox[0] - b.bbox[0],
  );
}
