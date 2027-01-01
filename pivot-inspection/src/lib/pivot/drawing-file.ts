// Opens an uploaded drawing in the browser: images, TIFF, or one page of a PDF.
// A PDF reports its page count; the workspace offers every page for selection,
// so no page is dropped without the user choosing it.
import { buildInkMap, type InkMap } from "./balloons";

export const MAX_UPLOAD_BYTES = 40 * 1024 * 1024;
const MAX_PIXELS = 80_000_000;
const MAX_SIDE = 4000; // stored and shown
const AI_MAX_SIDE = 2400; // sent to the reader

export interface OpenedDrawing {
  name: string;
  dataUrl: string;
  aiDataUrl: string;
  width: number;
  height: number;
  ink: InkMap;
  /** Pages in the source file (1 for images). */
  pageCount: number;
  /** The PDF page that was opened, starting at 1 (1 for images). */
  page: number;
}

/** Returns the page number if it exists in the PDF, otherwise throws a message for the inspector. */
export function checkPdfPage(page: number, pageCount: number): number {
  if (!Number.isInteger(page) || page < 1 || page > pageCount)
    throw new Error(`This PDF has ${pageCount} page${pageCount === 1 ? "" : "s"}; page ${page} does not exist.`);
  return page;
}

/** Name used for a PDF page. Multi-page PDFs get a per-page name, so each page has its own saved layout. */
export function pdfPageName(fileName: string, page: number, pageCount: number): string {
  return pageCount > 1 ? `${fileName} (page ${page})` : fileName;
}

function scaled(source: CanvasImageSource, w: number, h: number, maxSide: number): HTMLCanvasElement {
  const k = Math.min(1, maxSide / Math.max(w, h));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the image.");
  ctx.fillStyle = "#fff"; // transparent CAD exports sit on white
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingQuality = "high";
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function fromPdf(data: ArrayBuffer, pageNo: number): Promise<{ canvas: HTMLCanvasElement; pageCount: number; page: number }> {
  const [pdfjs, worker] = await Promise.all([import("pdfjs-dist"), import("pdfjs-dist/build/pdf.worker.min.mjs?url")]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  const pdf = await pdfjs.getDocument({ data }).promise;
  const chosen = checkPdfPage(pageNo, pdf.numPages);
  const page = await pdf.getPage(chosen);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(200 / 72, 5000 / Math.max(base.width, base.height)) });
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the PDF.");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvas, canvasContext: ctx, viewport }).promise;
  return { canvas, pageCount: pdf.numPages, page: chosen };
}

async function fromTiff(data: ArrayBuffer): Promise<HTMLCanvasElement> {
  const UTIF = await import("utif2");
  const ifds = UTIF.decode(data);
  const first = ifds[0];
  if (!first) throw new Error("the TIFF has no image");
  UTIF.decodeImage(data, first);
  const rgba = UTIF.toRGBA8(first);
  const canvas = document.createElement("canvas");
  canvas.width = first.width;
  canvas.height = first.height;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("This browser cannot draw the image.");
  ctx.putImageData(new ImageData(new Uint8ClampedArray(rgba), first.width, first.height), 0, 0);
  return canvas;
}

function fromImage(file: Blob): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("the file is not an image this browser can read"));
    };
    img.src = url;
  });
}

/** Opens an image, TIFF, or one page of a PDF (`page` is 1-based and ignored for images). */
export async function openDrawing(file: Blob, name: string, page = 1): Promise<OpenedDrawing> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error("The file is larger than 40 MB.");
  try {
    const lower = name.toLowerCase();
    const head = new Uint8Array(await file.slice(0, 5).arrayBuffer());
    const isPdf = lower.endsWith(".pdf") || String.fromCharCode(...head) === "%PDF-";
    let source: HTMLCanvasElement | HTMLImageElement;
    let pageCount = 1;
    let openedPage = 1;
    if (isPdf) {
      const pdf = await fromPdf(await file.arrayBuffer(), page);
      source = pdf.canvas;
      pageCount = pdf.pageCount;
      openedPage = pdf.page;
    } else if (/\.tiff?$/.test(lower) || file.type === "image/tiff") source = await fromTiff(await file.arrayBuffer());
    else source = await fromImage(file);
    const w = source.width;
    const h = source.height;
    if (!w || !h) throw new Error("the image is empty");
    if (w * h > MAX_PIXELS) throw new Error("image is too large");
    const full = scaled(source, w, h, MAX_SIDE);
    const ai = scaled(full, full.width, full.height, AI_MAX_SIDE);
    return {
      name,
      dataUrl: full.toDataURL("image/jpeg", 0.92),
      aiDataUrl: ai.toDataURL("image/jpeg", 0.9),
      width: full.width,
      height: full.height,
      ink: buildInkMap(full, full.width, full.height),
      pageCount,
      page: openedPage,
    };
  } catch (e) {
    throw new Error(`Cannot open '${name}': ${e instanceof Error ? e.message : "unknown error"}`);
  }
}
