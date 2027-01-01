// Balloon placement and drawing, ported from balloon_layout.py and balloon_engine.py.
import type { Characteristic, Point } from "./types";

// Same colours as the original balloon engine: [edge, fill, ink]
export const COLORS = {
  pending: ["#2563eb", "#eff6ff", "#1e3a8a"],
  critical: ["#d97706", "#fef3c7", "#78350f"],
  verified: ["#22c55e", "#f0fdf4", "#14532d"],
} as const;

export const stateOf = (c: Characteristic) => (c.verified ? "verified" : c.is_critical ? "critical" : "pending");
export const engineRadius = (width: number, height: number) => Math.max(16, Math.trunc(Math.min(width, height) * 0.015));

/** Summed-area table of dark pixels, at a reduced scale. */
export interface InkMap {
  scale: number;
  width: number;
  height: number;
  sums: Uint32Array;
}

export function buildInkMap(source: CanvasImageSource, width: number, height: number): InkMap {
  const scale = Math.min(1, 1400 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale));
  const h = Math.max(1, Math.round(height * scale));
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  const sums = new Uint32Array((w + 1) * (h + 1));
  if (!ctx) return { scale, width: w, height: h, sums };
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(source, 0, 0, w, h);
  const px = ctx.getImageData(0, 0, w, h).data;
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const gray = 0.299 * (px[i] ?? 255) + 0.587 * (px[i + 1] ?? 255) + 0.114 * (px[i + 2] ?? 255);
      if (gray < 140) row++;
      sums[(y + 1) * (w + 1) + x + 1] = (sums[y * (w + 1) + x + 1] ?? 0) + row;
    }
  }
  return { scale, width: w, height: h, sums };
}

function inkShare(ink: InkMap, x: number, y: number, r: number): number {
  const s = ink.scale;
  const clampX = (v: number) => Math.max(0, Math.min(ink.width, Math.round(v * s)));
  const clampY = (v: number) => Math.max(0, Math.min(ink.height, Math.round(v * s)));
  const x1 = clampX(x - r);
  const x2 = clampX(x + r);
  const y1 = clampY(y - r);
  const y2 = clampY(y + r);
  const at = (px: number, py: number) => ink.sums[py * (ink.width + 1) + px] ?? 0;
  const total = at(x2, y2) - at(x2, y1) - at(x1, y2) + at(x1, y1);
  return total / Math.max((x2 - x1) * (y2 - y1), 1);
}

/** Chooses balloon positions that do not sit on each other or on callouts. */
export function placeBalloons(chars: Characteristic[], ink: InkMap | null, w: number, h: number): void {
  const r = engineRadius(w, h);
  const placed: Point[] = [];
  for (const c of chars) {
    const [x1, y1, x2, y2] = c.bbox;
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    let best: Point | null = null;
    let bestCost = Infinity;
    for (const ring of [1.25, 1.7, 2.4, 3.3]) {
      for (let ang = 0; ang < 360; ang += 30) {
        const dx = Math.cos((ang * Math.PI) / 180);
        const dy = Math.sin((ang * Math.PI) / 180);
        // Distance from the callout's edge, so long callouts are cleared too
        const bx = cx + dx * ((x2 - x1) / 2 + r * ring);
        const by = cy + dy * ((y2 - y1) / 2 + r * ring);
        if (!(bx >= r + 2 && bx <= w - r - 2 && by >= r + 2 && by <= h - r - 2)) continue;
        let onText = 0;
        for (const o of chars) {
          const gx = Math.max(o.bbox[0] - bx, bx - o.bbox[2], 0);
          const gy = Math.max(o.bbox[1] - by, by - o.bbox[3], 0);
          if (Math.hypot(gx, gy) < r) onText++;
        }
        const clash = placed.filter(([px, py]) => Math.hypot(bx - px, by - py) < 2 * r + 3).length;
        const cost =
          12 * clash + 8 * onText + 6 * (ink ? inkShare(ink, bx, by, r) : 0) + ring + (dx < 0.1 && dy < 0.1 ? 0 : 0.3);
        if (cost < bestCost) {
          best = [Math.round(bx), Math.round(by)];
          bestCost = cost;
        }
      }
    }
    const clamp = (v: number, max: number) => Math.round(Math.max(r + 2, Math.min(Math.max(max - r - 2, r + 2), v)));
    best ??= [clamp(cx, w), clamp(cy, h)];
    c.balloon_pos = best;
    placed.push(best);
  }
}

/** Where a balloon sits: its chosen position, or the engine's default rule. */
export function balloonAt(c: Characteristic, radius: number, width: number, height: number): Point {
  if (c.balloon_pos) return c.balloon_pos;
  const [x1, y1, x2, y2] = c.bbox;
  const o = radius * 1.6;
  const r = radius + 4;
  const lim = (v: number, m: number) => Math.max(r, Math.min(m - r, v));
  return [lim(x1 > o ? x1 - o : x2 + o, width), lim(y1 > o ? y1 - o : y2 + o, height)];
}

export function paintBalloon(
  ctx: CanvasRenderingContext2D,
  c: Characteristic,
  radius: number,
  width: number,
  height: number,
  selected = false,
): void {
  const [edge, fill, ink] = COLORS[stateOf(c)];
  const [bx, by] = balloonAt(c, radius, width, height);
  const [x1, y1, x2, y2] = c.bbox;
  const r = radius * (selected ? 1.18 : 1);
  // The leader stops at the callout's edge so the number stays readable
  const ex = Math.max(x1, Math.min(x2, bx));
  const ey = Math.max(y1, Math.min(y2, by));
  if (selected) {
    ctx.fillStyle = edge + "22";
    ctx.strokeStyle = edge;
    ctx.lineWidth = 1.5;
    ctx.fillRect(x1 - 3, y1 - 3, x2 - x1 + 6, y2 - y1 + 6);
    ctx.strokeRect(x1 - 3, y1 - 3, x2 - x1 + 6, y2 - y1 + 6);
  }
  ctx.strokeStyle = edge;
  ctx.lineWidth = selected ? 2 : 1.2;
  ctx.beginPath();
  ctx.moveTo(bx, by);
  ctx.lineTo(ex, ey);
  ctx.stroke();
  ctx.fillStyle = edge;
  ctx.beginPath();
  ctx.arc(ex, ey, 2.2, 0, 7);
  ctx.fill();
  ctx.beginPath();
  ctx.arc(bx, by, r, 0, 7);
  ctx.fillStyle = selected ? edge : fill;
  ctx.fill();
  ctx.lineWidth = 2;
  ctx.stroke();
  const t = String(c.balloon_no);
  ctx.fillStyle = selected ? "#fff" : ink;
  ctx.font = `700 ${r * (t.length > 2 ? 0.8 : 1.02)}px system-ui,Arial`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(t, bx, by + r * 0.05);
}

/** The drawing with its balloons, as a JPEG data URL, for the PDF. */
export function renderBallooned(img: HTMLImageElement, chars: Characteristic[], radius: number): string {
  const canvas = document.createElement("canvas");
  canvas.width = img.width;
  canvas.height = img.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) return img.src;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0);
  for (const c of chars) paintBalloon(ctx, c, radius, img.width, img.height);
  return canvas.toDataURL("image/jpeg", 0.92);
}
