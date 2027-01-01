// PIVOT inspection workspace. A direct port of the original static/app.js:
// it drives the markup in src/routes/index.tsx by element id, and that
// component never re-renders, so the DOM is owned here.
/* eslint-disable @typescript-eslint/no-explicit-any */
import { balloonAt as balloonPosition, engineRadius, paintBalloon, placeBalloons, renderBallooned, stateOf } from "./balloons";
import { manufacturability, qualityScore } from "./checks";
import { toDetections, type RawCallout } from "./detections";
import { openDrawing, pdfPageName, type OpenedDrawing } from "./drawing-file";
import { buildExcel, buildPdf, downloadBlob } from "./exports";
import { recordExport, type ExportFormat } from "./export-log";
import { buildCharacteristics, parseCallout } from "./parse";
import { compareRevisions, releaseProblem, type RevisionDiff } from "./revision";
import { currentUser, getLayout, listLayouts, logComparison, saveLayout, type LayoutMeta } from "./store";
import type { Characteristic } from "./types";

export type AnalyzeResult = { ok: true; items: RawCallout[]; other_text: string[] } | { ok: false; error: string };
export interface WorkspaceDeps {
  analyze: (image: string) => Promise<AnalyzeResult>;
  goSignIn: () => void;
}

// One made-up drawing stands in until the original 'Test files' are uploaded.
const SAMPLES = [{ name: "Sample bracket", url: "/samples/sample-bracket.svg" }];

const TYPES: Record<string, string> = { LinearDimensioning: "Linear", Diameter: "Diameter", Radius: "Radius", Angular: "Angle", Chamfer: "Chamfer", Square: "Square", Thread: "Thread", SurfaceFinish: "Surface finish", "GD&T": "GD&T", SphericalDiameter: "Spherical diameter", SphericalRadius: "Spherical radius", ControlledRadius: "Controlled radius", ArcLength: "Arc length" };
const FILTERS: Record<string, [string, (c: Characteristic) => boolean]> = {
  all: ["All", () => true],
  review: ["Needs review", (c) => !c.verified && c.read_state !== "ready"],
  critical: ["Critical", (c) => c.is_critical],
  open: ["Not verified", (c) => !c.verified],
  fail: ["Failed", (c) => c.pass_fail === "Fail"],
};
const DEFAULT_FOOT = "Scroll to zoom, drag to pan. Drag a balloon to move it.";

interface Source { file?: File; sample?: { name: string; url: string }; page?: number; drawing?: OpenedDrawing }
interface State {
  img: HTMLImageElement | null; clean: string | null; radius: number; chars: Characteristic[]; sel: number | null;
  name: string; source: Source | null; result: any; filter: string; status: string; layoutId: string | null;
  dirty: boolean; diff: RevisionDiff | null; adding: boolean; cursor: string;
}

export function initWorkspace(deps: WorkspaceDeps): () => void {
  const abort = new AbortController();
  const signal = abort.signal;
  const $ = (id: string): any => document.getElementById(id);
  const esc = (v: unknown) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c] ?? c);
  const fmt = (v: unknown) => (v == null || v === "" ? "–" : String(+(+(v as number)).toFixed(4)));
  const on = (target: EventTarget, type: string, handler: (e: any) => void, options: AddEventListenerOptions = {}) =>
    target.addEventListener(type, handler, { ...options, signal });

  const S: State = { img: null, clean: null, radius: 18, chars: [], sel: null, name: "", source: null, result: null, filter: "all", status: "Draft", layoutId: null, dirty: false, diff: null, adding: false, cursor: "" };
  const view = { k: 1, x: 0, y: 0 };
  const locked = () => S.status === "Released";
  const byId = (id: number | null) => S.chars.find((c) => c.id === id);

  /* ── messages ── */
  function toast(text: string, { bad = false, action, run }: { bad?: boolean; action?: string; run?: () => void } = {}) {
    const el = document.createElement("div");
    el.className = "toast" + (bad ? " bad" : "");
    el.append(text);
    if (action && run) { const b = document.createElement("button"); b.textContent = action; b.onclick = () => { run(); el.remove(); }; el.append(b); }
    $("toasts").append(el);
    setTimeout(() => el.remove(), bad || action ? 8000 : 4000);
  }
  const fail = (err: unknown) => toast(err instanceof Error ? err.message : "Something went wrong.", { bad: true });
  /** The signed-in person, or null after telling them what sign-in unlocks. */
  async function needUser(what: string) {
    const user = await currentUser();
    if (!user) toast(`Sign in to ${what}.`, { action: "Sign in", run: deps.goSignIn });
    return user;
  }

  /* ── canvas ── */
  const canvas: HTMLCanvasElement = $("cadCanvas");
  const ctx = canvas.getContext("2d") as CanvasRenderingContext2D;
  const stage: HTMLElement = $("stage");
  let frame = 0;
  const redrawCanvas = () => { if (!frame) frame = requestAnimationFrame(() => { frame = 0; draw(); }); };
  const stageSize = () => ({ w: stage.clientWidth, h: stage.clientHeight - 33 });

  function resetZoom() {
    if (!S.img) return;
    const { w, h } = stageSize();
    view.k = Math.min((w - 24) / S.img.width, (h - 24) / S.img.height);
    view.x = (w - S.img.width * view.k) / 2; view.y = (h - S.img.height * view.k) / 2;
    redrawCanvas();
  }
  function zoomAt(f: number, px: number, py: number) {
    const k = Math.min(Math.max(view.k * f, 0.1), 12);
    view.x = px - ((px - view.x) * k) / view.k; view.y = py - ((py - view.y) * k) / view.k; view.k = k;
    redrawCanvas();
  }
  const zoomCentre = (f: number) => { const { w, h } = stageSize(); zoomAt(f, w / 2, h / 2); };
  const balloonAt = (c: Characteristic) => balloonPosition(c, S.radius, S.img?.width ?? 0, S.img?.height ?? 0);
  function draw() {
    const dpr = window.devicePixelRatio || 1, W = stage.clientWidth, H = stage.clientHeight;
    if (canvas.width !== Math.round(W * dpr) || canvas.height !== Math.round(H * dpr)) { canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr); }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0); ctx.clearRect(0, 0, W, H);
    if (!S.img) return;
    ctx.setTransform(dpr * view.k, 0, 0, dpr * view.k, dpr * view.x, dpr * view.y);
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(S.img, 0, 0);
    if ($("toggleGrid").checked) drawGrid(S.img);
    if ($("toggleBalloons").checked) {
      for (const c of S.chars) if (c.id !== S.sel) paintBalloon(ctx, c, S.radius, S.img.width, S.img.height);
      const s = byId(S.sel); if (s) paintBalloon(ctx, s, S.radius, S.img.width, S.img.height, true);
    }
    $("canvasCoords").textContent = `${S.cursor}${Math.round(view.k * 100)}%`;
  }
  function drawGrid(img: HTMLImageElement) {
    const { width: W, height: H } = img;
    ctx.save(); ctx.strokeStyle = "rgba(37,99,235,.45)"; ctx.fillStyle = "rgba(37,99,235,.7)"; ctx.lineWidth = 1 / view.k; ctx.setLineDash([6 / view.k, 5 / view.k]);
    ctx.beginPath(); for (let i = 1; i < 4; i++) { ctx.moveTo((W * i) / 4, 0); ctx.lineTo((W * i) / 4, H); ctx.moveTo(0, (H * i) / 4); ctx.lineTo(W, (H * i) / 4); } ctx.stroke();
    ctx.font = `600 ${13 / view.k}px system-ui`; ctx.textAlign = "left"; ctx.textBaseline = "top";
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) ctx.fillText("ABCD".charAt(r) + "-" + (c + 1), (W * c) / 4 + 6 / view.k, (H * r) / 4 + 6 / view.k);
    ctx.restore();
  }
  const toImage = (e: PointerEvent): [number, number] => { const b = canvas.getBoundingClientRect(); return [(e.clientX - b.left - view.x) / view.k, (e.clientY - b.top - view.y) / view.k]; };
  function hit(x: number, y: number): { c: Characteristic; balloon: boolean } | null {
    if (!$("toggleBalloons").checked) return null;
    for (let i = S.chars.length - 1; i >= 0; i--) { const c = S.chars[i]; if (!c) continue; const [bx, by] = balloonAt(c); if (Math.hypot(x - bx, y - by) <= S.radius + 3) return { c, balloon: true }; }
    const c = S.chars.find((c) => x >= c.bbox[0] - 4 && x <= c.bbox[2] + 4 && y >= c.bbox[1] - 4 && y <= c.bbox[3] + 4);
    return c ? { c, balloon: false } : null;
  }
  const pointers = new Map<number, PointerEvent>();
  let drag: { x: number; y: number; vx: number; vy: number; moved: boolean; h: ReturnType<typeof hit>; at: [number, number] } | null = null;
  let pinch = 0;
  on(canvas, "pointerdown", (e: PointerEvent) => {
    if (!S.img) return;
    canvas.setPointerCapture(e.pointerId); pointers.set(e.pointerId, e);
    if (pointers.size === 2) { drag = null; pinch = 0; return; }
    const [x, y] = toImage(e), h = hit(x, y);
    drag = { x: e.clientX, y: e.clientY, vx: view.x, vy: view.y, moved: false, h, at: [x, y] };
  });
  on(canvas, "pointermove", (e: PointerEvent) => {
    if (!S.img) return;
    if (pointers.has(e.pointerId)) pointers.set(e.pointerId, e);
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      if (!a || !b) return;
      const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), r = canvas.getBoundingClientRect();
      if (pinch) zoomAt(d / pinch, (a.clientX + b.clientX) / 2 - r.left, (a.clientY + b.clientY) / 2 - r.top);
      pinch = d; return;
    }
    const [x, y] = toImage(e);
    if (drag) {
      if (Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 4) drag.moved = true;
      if (drag.moved && drag.h?.balloon && !locked() && !S.adding) { const r = S.radius; drag.h.c.balloon_pos = [Math.round(Math.max(r, Math.min(S.img.width - r, x))), Math.round(Math.max(r, Math.min(S.img.height - r, y)))]; S.dirty = true; }
      else if (drag.moved) { canvas.classList.add("drag"); view.x = drag.vx + e.clientX - drag.x; view.y = drag.vy + e.clientY - drag.y; }
    } else canvas.classList.toggle("over", !!hit(x, y));
    S.cursor = x >= 0 && y >= 0 && x < S.img.width && y < S.img.height ? `${zoneOf(x, y)}  X ${Math.round(x)}  Y ${Math.round(y)}  ` : "";
    redrawCanvas();
  });
  const endPointer = (e: PointerEvent) => {
    pointers.delete(e.pointerId); canvas.classList.remove("drag");
    if (drag && !drag.moved && e.type === "pointerup") { if (S.adding) addAt(...drag.at); else if (drag.h) selectCharacteristic(drag.h.c.id, { reveal: true }); }
    drag = null;
  };
  on(canvas, "pointerup", endPointer); on(canvas, "pointercancel", endPointer);
  on(canvas, "wheel", (e: WheelEvent) => { if (!S.img) return; e.preventDefault(); const r = canvas.getBoundingClientRect(); zoomAt(Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.004), e.clientX - r.left, e.clientY - r.top); }, { passive: false });
  const resize = new ResizeObserver(() => redrawCanvas());
  resize.observe(stage);

  /* ── loading a drawing ── */
  const loadImage = (src: string) => new Promise<HTMLImageElement>((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error("The drawing image could not be displayed.")); i.src = src; });
  function confirmReplace() { return !(S.dirty && S.chars.some((c) => c.verified)) || confirm("This drawing has verified characteristics that are not saved. Replace them?"); }
  /** Shows the PDF page picker for a multi-page PDF, listing every page; hides it for images and samples. */
  function syncPageSelector(drawing: OpenedDrawing) {
    const select = $("pageSelect") as HTMLSelectElement;
    if (drawing.pageCount <= 1) {
      $("pageSelectWrap").hidden = true;
      select.replaceChildren();
      return;
    }
    select.replaceChildren(...Array.from({ length: drawing.pageCount }, (_, i) => new Option(`${i + 1} of ${drawing.pageCount}`, String(i + 1))));
    select.value = String(drawing.page);
    $("pageSelectWrap").hidden = false;
  }
  // Choosing another page re-opens the same file at that page and analyses it, like picking a new file
  on($("pageSelect"), "change", (e) => {
    const file = S.source?.file;
    if (!file) return;
    void openSource({ file, page: Number(e.target.value) });
  });
  async function openSource(source: Source) {
    if (!confirmReplace()) return;
    $("toasts").replaceChildren();
    S.source = source;
    await runInspectionAnalysis(true);
  }
  async function sourceDrawing(source: Source): Promise<OpenedDrawing> {
    if (source.drawing) return source.drawing;
    if (source.file) {
      const opened = await openDrawing(source.file, source.file.name, source.page ?? 1);
      // Each PDF page gets its own name, so its saved layout and exports do not collide with other pages
      return (source.drawing = { ...opened, name: pdfPageName(source.file.name, opened.page, opened.pageCount) });
    }
    if (source.sample) {
      const res = await fetch(source.sample.url);
      if (!res.ok) throw new Error(`Sample drawing '${source.sample.name}' was not found.`);
      return (source.drawing = await openDrawing(await res.blob(), source.sample.url.split("/").pop() ?? source.sample.name));
    }
    throw new Error("Choose a drawing first (JPG, PNG, TIFF or PDF).");
  }
  async function runInspectionAnalysis(skipConfirm?: unknown) {
    if (!S.source) { openSamples(); return; }
    if (skipConfirm !== true && !confirmReplace()) return;
    $("empty").hidden = true; $("busy").hidden = false; $("btnAutoBalloon").disabled = true;
    const t0 = Date.now(), tick = setInterval(() => { $("busyTime").textContent = `${Math.round((Date.now() - t0) / 1000)} s`; }, 500);
    $("busyTime").textContent = "";
    try {
      const drawing = await sourceDrawing(S.source);
      syncPageSelector(drawing);
      const radius = engineRadius(drawing.width, drawing.height);
      const user = await currentUser();
      if (!user) {
        await show({ name: drawing.name, image: drawing.dataUrl, radius, chars: [], result: null });
        toast("Sign in to read the dimensions automatically. You can add balloons by hand meanwhile.", { action: "Sign in", run: deps.goSignIn });
        return;
      }
      const read = await deps.analyze(drawing.aiDataUrl);
      if (!read.ok) {
        if (!S.img || S.name !== drawing.name) await show({ name: drawing.name, image: drawing.dataUrl, radius, chars: [], result: null });
        throw new Error(read.error);
      }
      const found = toDetections(read.items, drawing.width, drawing.height);
      const chars = buildCharacteristics(found, drawing.width, drawing.height);
      for (const c of chars) {
        // Unlike the original reader, the AI reader's accuracy has not been measured
        if (c.read_state === "ready") { c.read_state = "review"; c.read_reason = c.read_reason || "Read by AI. Compare with the drawing."; }
      }
      placeBalloons(chars, drawing.ink, drawing.width, drawing.height);
      const annotation = [...found.map((f) => f.value), ...read.other_text].join("  ");
      const results = { views: null, symbols: found, dimensions: chars.map((c) => c.raw_ocr).filter(Boolean), annotation_text: annotation };
      const quality = qualityScore(results), mfg = manufacturability(results);
      const notes = ["Dimensions were read by AI, not by the original PIVOT reader. Compare every value with the drawing."];
      await show({ name: drawing.name, image: drawing.dataUrl, radius, chars, result: { quality_score: quality.quality_score, mfg_score: mfg.manufacturing_score, quality, manufacturability: mfg, notes, reader: "ai" } });
      if (!S.chars.length) toast("No dimensions were found. Use Add to place them yourself.");
      else toast(`${S.chars.length} characteristics found in ${((Date.now() - t0) / 1000).toFixed(1)} s.`);
      $("footNote").textContent = notes[0];
    } catch (err) { fail(err); if (!S.img) $("empty").hidden = false; }
    finally { clearInterval(tick); $("busy").hidden = true; $("btnAutoBalloon").disabled = false; }
  }
  async function show({ name, image, radius, chars, result, status = "Draft", layoutId = null, rev, layoutRev }: { name: string; image: string; radius: number; chars: Characteristic[]; result: any; status?: string; layoutId?: string | null; rev?: string; layoutRev?: string }) {
    S.img = await loadImage(image);
    Object.assign(S, { clean: image, radius, chars, result, name, status, layoutId, sel: null, dirty: false, diff: null, filter: "all" });
    if (rev) $("drawingRev").value = rev;
    if (layoutRev) $("layoutRev").value = layoutRev; else if (!layoutId) $("layoutRev").value = "1.0";
    $("drawingNameLabel").textContent = name; $("drawingNameLabel").title = name;
    $("empty").hidden = true; $("legend").hidden = false; $("tableSearch").value = ""; $("footNote").textContent = DEFAULT_FOOT;
    setAdding(false); refresh(); resetZoom();
  }

  /* ── table ── */
  function refresh() {
    const n = S.chars.length, v = S.chars.filter((c) => c.verified).length;
    $("statTotalChars").textContent = n; $("statCriticalChars").textContent = S.chars.filter((c) => c.is_critical).length; $("statVerifiedChars").textContent = v;
    $("statQualityScore").textContent = S.result?.quality_score != null ? `${S.result.quality_score}` : "–";
    const pct = n ? Math.round((v / n) * 100) : 0; $("progress").setAttribute("aria-valuenow", pct); $("progress").firstElementChild.style.width = pct + "%";
    $("layoutStatusBadge").textContent = locked() ? "Released" : S.layoutId && !S.dirty ? "Draft saved" : "Draft"; $("layoutStatusBadge").classList.toggle("released", locked());
    for (const id of ["btnAdd", "btnRenumber", "btnSave", "btnGate", "btnDelete", "btnVerifyChar"]) $(id).disabled = locked() || !S.img;
    for (const id of ["btnChecks", "btnRevision", "btnExport"]) $(id).disabled = !S.img;
    $("inspectorDetailPanel").querySelectorAll("input,select").forEach((e: any) => { e.disabled = locked(); });
    $("chips").innerHTML = Object.entries(FILTERS).map(([k, [label, f]]) => `<button data-f="${k}" aria-pressed="${S.filter === k}">${label} ${S.chars.filter(f).length}</button>`).join("");
    $("chips").hidden = !n;
    renderCharacteristicsTable(); renderEditor(); redrawCanvas();
  }
  function visible() {
    const q = $("tableSearch").value.trim().toLowerCase(), f = (FILTERS[S.filter] ?? FILTERS["all"])?.[1] ?? (() => true);
    return S.chars.filter((c) => f(c) && (!q || [c.balloon_no, c.zone, c.specification, c.suggested_tool, TYPES[c.type] || c.type, c.view, c.notes].join(" ").toLowerCase().includes(q)));
  }
  const limitsOf = (c: Characteristic) => c.lower_limit == null ? (c.tolerance_source === "gauge" ? "Gauge" : "–") : c.type === "SurfaceFinish" ? `max ${fmt(c.upper_limit)}` : `${fmt(c.lower_limit)} – ${fmt(c.upper_limit)}${c.unit === "°" ? "°" : ""}`;
  function renderCharacteristicsTable() {
    const rows = visible();
    $("characteristicsTableBody").innerHTML = rows.map((c) => {
      const flag = !c.verified && c.read_state !== "ready" ? `<span class="state ${esc(c.read_state)}">${c.read_state === "incomplete" ? "Incomplete" : "Review"}</span>` : "";
      const m = c.actual_measurement == null || (c.actual_measurement as unknown) === "" ? "–" : `<span class="${c.pass_fail === "Fail" ? "fail" : c.pass_fail === "Pass" ? "pass" : ""}">${fmt(c.actual_measurement)}</span>`;
      return `<tr data-id="${c.id}" class="${c.id === S.sel ? "sel" : ""}"><td class="c"><span class="no ${stateOf(c)}">${esc(c.balloon_no)}</span></td><td>${esc(c.zone)}</td>
      <td><span class="spec">${esc(c.specification)}</span> ${flag}<span class="sub">${esc(TYPES[c.type] || c.type)}${c.is_critical ? ", critical" : ""}</span></td>
      <td class="r lim">${esc(limitsOf(c))}</td><td class="tool" title="${esc(c.suggested_tool)}">${esc(c.suggested_tool)}</td><td class="r">${m}</td>
      <td class="c"><button class="vbox ${c.verified ? "on" : ""}" data-verify="${c.id}" ${locked() ? "disabled" : ""} aria-pressed="${!!c.verified}" aria-label="Verify balloon ${esc(c.balloon_no)}"><svg class="i s"><use href="#i-check"/></svg></button></td></tr>`;
    }).join("");
    $("tableEmpty").hidden = rows.length > 0;
    $("tableEmpty").textContent = S.chars.length ? "Nothing matches this filter." : S.img ? "No characteristics. Use Add to place one on the drawing." : "Characteristics appear here after a drawing is read.";
  }
  on($("characteristicsTableBody"), "click", (e) => {
    const v = e.target.closest("[data-verify]"); if (v) { toggleVerify(+v.dataset.verify); return; }
    const r = e.target.closest("tr"); if (r) selectCharacteristic(+r.dataset.id, { centre: true });
  });
  on($("chips"), "click", (e) => { const b = e.target.closest("[data-f]"); if (b) { S.filter = b.dataset.f; refresh(); } });
  on($("tableSearch"), "input", renderCharacteristicsTable);

  function selectCharacteristic(id: number, { centre = false, reveal = false } = {}) {
    S.sel = id; const c = byId(id); if (!c) return;
    if (reveal && !visible().includes(c)) { S.filter = "all"; $("tableSearch").value = ""; }
    if (centre) { const { w, h } = stageSize(); view.x = w / 2 - c.center[0] * view.k; view.y = h / 2 - c.center[1] * view.k; }
    refresh();
    $("characteristicsTableBody").querySelector(".sel")?.scrollIntoView({ block: "nearest" });
  }
  function step(d: number) {
    const rows = visible(); if (!rows.length) return;
    const i = rows.findIndex((c) => c.id === S.sel);
    const next = rows[i < 0 ? 0 : (i + d + rows.length) % rows.length];
    if (next) selectCharacteristic(next.id, { centre: true });
  }

  /* ── editor ── */
  $("editType").innerHTML = Object.entries(TYPES).map(([k, v]) => `<option value="${esc(k)}">${esc(v)}</option>`).join("");
  function renderEditor() {
    const c = byId(S.sel); $("inspectorDetailPanel").hidden = !c; if (!c || !S.img) return;
    $("selectedCharBadge").textContent = `Balloon ${c.balloon_no}`;
    const st = $("edState"), open = !c.verified && c.read_state !== "ready";
    st.hidden = !open; st.className = `state ${c.read_state}`; st.textContent = c.read_state === "incomplete" ? "Incomplete" : "Review";
    $("edReason").hidden = !c.read_reason || c.verified; $("edReason").textContent = c.read_reason || "";
    if (![...$("editType").options].some((o: HTMLOptionElement) => o.value === c.type)) $("editType").add(new Option(c.type, c.type));
    const set = (id: string, v: unknown) => { if (document.activeElement !== $(id)) $(id).value = v ?? ""; };
    set("editSpec", c.specification); set("editType", c.type); set("editNominal", c.nominal); set("editUpper", c.upper_limit == null ? "" : c.upper_tol); set("editLower", c.lower_limit == null ? "" : c.lower_tol);
    set("editActual", c.actual_measurement); set("editTool", c.suggested_tool); set("editNotes", c.notes);
    $("btnVerifyChar").textContent = c.verified ? "Undo verify" : "Verify and next"; $("btnVerifyChar").classList.toggle("go", !c.verified);
    const sources: Record<string, string> = { drawing: "Tolerance from the drawing", "ISO 2768-m": "Default tolerance: ISO 2768-m", inspector: "Tolerance set by inspector", gauge: "Checked with a gauge" };
    const src = sources[c.tolerance_source] || "No tolerance";
    $("edSource").textContent = src + (c.source === "manual" ? "" : `, read at ${Math.round((c.confidence ?? 0) * 100)}% confidence`);
    const p = $("edCrop").getContext("2d"), [x1, y1, x2, y2] = c.bbox, w = Math.max((x2 - x1) * 1.7, ((y2 - y1) * 1.7 * 10) / 7, 70), h = w * 0.7;
    p.fillStyle = "#fff"; p.fillRect(0, 0, 300, 210); p.imageSmoothingQuality = "high"; p.drawImage(S.img, (x1 + x2 - w) / 2, (y1 + y2 - h) / 2, w, h, 0, 0, 300, 210);
  }
  function judge(c: Characteristic) {
    const m = c.actual_measurement;
    c.pass_fail = m == null || (m as unknown) === "" || c.lower_limit == null || c.upper_limit == null ? "Pending" : m >= c.lower_limit - 1e-9 && m <= c.upper_limit + 1e-9 ? "Pass" : "Fail";
  }
  function changed(c: Characteristic, { requirement = true } = {}) { S.dirty = true; if (requirement) c.verified = false; judge(c); refresh(); }
  function editSpec() {
    const c = byId(S.sel); if (!c || locked()) return;
    const text = $("editSpec").value.trim(), type = $("editType").value, typeOnly = type !== c.type;
    if (!text || (text === c.specification && !typeOnly)) return;
    const p = parseCallout(text, type);
    Object.assign(c, { specification: text, type: typeOnly ? type : p.type, suggested_tool: p.suggested_tool, nominal: p.nominal, upper_tol: p.upper_tol, lower_tol: p.lower_tol, upper_limit: p.upper_limit, lower_limit: p.lower_limit, unit: p.unit, is_critical: p.is_critical, quantity: p.quantity, depth: p.depth, tolerance_source: p.tolerance_source, read_state: p.read_state, read_reason: p.read_reason });
    changed(c);
  }
  function editNumbers() {
    const c = byId(S.sel); if (!c || locked()) return;
    const num = (id: string) => ($(id).value.trim() === "" ? null : Number($(id).value));
    const n = num("editNominal"), u = num("editUpper"), l = num("editLower");
    const round = (v: number) => +v.toFixed(4);
    c.nominal = n; c.upper_tol = u ?? 0; c.lower_tol = l ?? 0;
    const full = n != null && u != null && l != null;
    if (full && u < l) toast("The upper tolerance is below the lower tolerance.", { bad: true });
    c.upper_limit = full ? round(n + u) : null; c.lower_limit = full ? round(n + l) : null;
    c.tolerance_source = full ? "inspector" : "none"; c.is_critical = full && Math.min(Math.abs(u), Math.abs(l)) <= 0.02;
    c.read_state = full ? "ready" : "incomplete"; c.read_reason = full ? "" : "Enter the nominal and both tolerances.";
    changed(c);
  }
  on($("editSpec"), "change", editSpec); on($("editType"), "change", editSpec);
  for (const id of ["editNominal", "editUpper", "editLower"]) on($(id), "change", editNumbers);
  on($("editActual"), "input", () => { const c = byId(S.sel); if (c) { c.actual_measurement = $("editActual").value.trim() === "" ? null : Number($("editActual").value); changed(c, { requirement: false }); } });
  on($("editTool"), "change", () => { const c = byId(S.sel); if (c) { c.suggested_tool = $("editTool").value; changed(c, { requirement: false }); } });
  on($("editNotes"), "change", () => { const c = byId(S.sel); if (c) { c.notes = $("editNotes").value; changed(c, { requirement: false }); } });

  function toggleVerify(id: number | null, advance?: boolean) {
    const c = byId(id); if (!c || locked()) return;
    if (!c.verified && c.nominal == null && !(c.notes || "").trim()) { selectCharacteristic(c.id, { centre: true }); toast("Enter a value, or a note saying how it is checked, before verifying.", { bad: true }); return; }
    c.verified = !c.verified; S.dirty = true; S.sel = c.id;
    if (c.verified && advance) { const next = nextOpen(c); if (next) { selectCharacteristic(next.id, { centre: true }); return; } toast("Every characteristic is verified. The layout is ready to release."); }
    refresh();
  }
  function nextOpen(after: Characteristic) { const i = S.chars.indexOf(after); return [...S.chars.slice(i + 1), ...S.chars.slice(0, i + 1)].find((c) => !c.verified); }
  function deleteSelectedChar() {
    const c = byId(S.sel); if (!c || locked()) return;
    const i = S.chars.indexOf(c); S.chars.splice(i, 1); S.sel = null; S.dirty = true; refresh();
    toast(`Balloon ${c.balloon_no} deleted.`, { action: "Undo", run: () => { S.chars.splice(i, 0, c); selectCharacteristic(c.id); } });
  }
  function renumberCharacteristics() {
    if (locked() || !S.chars.length) return;
    const old = S.chars.map((c) => c.balloon_no); S.chars.forEach((c, i) => { c.balloon_no = i + 1; }); S.dirty = true; refresh();
    toast("Balloons renumbered.", { action: "Undo", run: () => { S.chars.forEach((c, i) => { const o = old[i]; if (o != null) c.balloon_no = o; }); refresh(); } });
  }
  const zoneOf = (x: number, y: number) => "ABCD".charAt(Math.max(0, Math.min(3, Math.floor((y / (S.img?.height ?? 1)) * 4)))) + "-" + (Math.max(0, Math.min(3, Math.floor((x / (S.img?.width ?? 1)) * 4))) + 1);
  function setAdding(value: boolean) { S.adding = value; canvas.classList.toggle("add", value); $("hint").hidden = !value; $("hint").textContent = "Click the dimension on the drawing. Esc cancels."; }
  function addAt(px: number, py: number) {
    setAdding(false);
    if (!S.img || px < 0 || py < 0 || px > S.img.width || py > S.img.height) return;
    const id = Math.max(0, ...S.chars.map((c) => c.id)) + 1, no = Math.max(0, ...S.chars.map((c) => +c.balloon_no || 0)) + 1, x = Math.round(px), y = Math.round(py);
    const r = S.radius, bx = x > 4 * r ? x - 2.4 * r : x + 2.4 * r, by = y > 3 * r ? y - 1.8 * r : y + 1.8 * r;
    S.chars.push({ id, balloon_no: no, type: "LinearDimensioning", description: "Added by inspector", raw_ocr: "", specification: "", nominal: null, upper_tol: 0, lower_tol: 0, upper_limit: null, lower_limit: null, unit: "mm", is_critical: false, suggested_tool: "", actual_measurement: null, pass_fail: "Pending", view: "General View", zone: zoneOf(x, y), confidence: 1, bbox: [x - 18, y - 10, x + 18, y + 10], center: [x, y], balloon_pos: [Math.round(bx), Math.round(by)], verified: false, notes: "", quantity: 1, depth: null, tolerance_source: "none", read_state: "incomplete", read_reason: "Type the callout, for example Ø16 ±0.05.", source: "manual" });
    S.dirty = true; selectCharacteristic(id, { reveal: true }); $("editSpec").focus();
  }

  /* ── dialogs ── */
  document.querySelectorAll("dialog").forEach((d) => on(d, "click", (e) => { if (e.target === d || e.target.closest("[data-close]")) d.close(); }));
  function openSamples() { $("samplesModal").showModal(); renderSamples(); }
  function renderSamples() { const q = $("sampleSearch").value.toLowerCase(), l = SAMPLES.filter((s) => s.name.toLowerCase().includes(q)); $("sampleList").innerHTML = l.map((s) => `<button data-s="${esc(s.url)}">${esc(s.name)}</button>`).join("") || '<p class="muted">No matching samples.</p>'; }
  on($("sampleSearch"), "input", renderSamples);
  on($("sampleList"), "click", (e) => { const b = e.target.closest("[data-s]"); const s = SAMPLES.find((x) => x.url === b?.dataset.s); if (s) { $("samplesModal").close(); $("fileInput").value = ""; void openSource({ sample: s }); } });

  function openQualityModal() {
    const r = S.result || {}, q = r.quality, m = r.manufacturability, body = $("qualityBody");
    const bar = (label: string, v: number | null | undefined) => (v == null ? "" : `<div class="meter"><span>${label}</span><i style="--v:${v}%"></i><span>${Math.round(v)}</span></div>`);
    const incomplete = S.chars.filter((c) => !c.verified && c.read_state === "incomplete").length, review = S.chars.filter((c) => !c.verified && c.read_state === "review").length;
    const li = (cls: string, a: string, b?: string) => `<li class="${esc(cls)}">${esc(a)}${b ? `<span>${esc(b)}</span>` : ""}</li>`;
    const plain = (s: unknown) => String(s).replace(/^[^\p{L}\p{N}]+/u, "");
    body.innerHTML = `<div class="scores"><div>Drawing quality<br><b>${q ? esc(q.quality_score) : "–"}</b> / 100${q ? bar("Dimension density", q.dimension_density) + bar("Symbol variety", q.symbol_diversity) + bar("Annotations", q.annotation_coverage) + bar("Views", q.view_completeness) : ""}</div>
    <div>Manufacturability<br><b>${m ? esc(m.manufacturing_score) : "–"}</b> / 100<p class="muted">${m ? esc(plain(m.summary)) : "Not available for this layout."}</p></div></div>
    <div><h3>Reading</h3><ul class="list">${incomplete ? li("high", `${incomplete} incomplete`, "A value or tolerance is missing.") : ""}${review ? li("medium", `${review} to compare with the drawing`, "They were read with lower confidence.") : ""}${!incomplete && !review ? li("ok", "No open reading issues") : ""}</ul></div>
    <div><h3>Drawing and manufacturing</h3><ul class="list">${(m?.warnings || []).map((w: any) => li(w.severity, w.issue, w.description)).join("")}${(m?.recommendations || []).map((x: any) => li("", plain(x.suggestion), x.action)).join("")}${m && !m.warnings.length && !m.recommendations.length ? li("ok", "No issues found") : ""}</ul></div>
    ${r.reader === "ai" ? "<div><h3>Reader accuracy</h3><p>These dimensions were read by AI. Its accuracy on your drawings has not been measured, so compare every value with the drawing before verifying it.</p></div>" : ""}
    <p class="muted">The scores are rule-based indicators. They do not certify compliance with ISO or ASME standards.</p>`;
    $("qualityModal").showModal();
  }

  const layoutLabel = (l: LayoutMeta) => `${l.drawing_name}, Rev ${l.drawing_revision}, layout ${l.layout_revision} (${l.status})`;
  async function openRevisionModal() {
    if (!(await needUser("compare with a saved layout"))) return;
    $("diffCounts").hidden = true; $("diffDetailsContainer").innerHTML = ""; $("btnApplyDiff").hidden = true; S.diff = null;
    try {
      const list = (await listLayouts()).filter((l) => l.layout_id !== S.layoutId || S.dirty);
      $("diffBase").innerHTML = list.map((l) => `<option value="${esc(l.layout_id)}">${esc(layoutLabel(l))}</option>`).join(""); $("btnRunDiff").disabled = !list.length;
      if (!list.length) $("diffDetailsContainer").innerHTML = '<p class="muted">No saved layouts yet. Save the earlier revision first, then open the new drawing.</p>';
      $("revisionModal").showModal();
    } catch (err) { fail(err); }
  }
  /** Saves a comparison to the history. Never rejects: the result is shown either way, and a failure is reported. */
  async function saveComparison(drawingName: string, fromRev: string, toRev: string, diff: RevisionDiff) {
    try {
      if (!(await logComparison(drawingName, fromRev, toRev, diff))) toast("Sign in to keep this comparison in your history.");
    } catch (err) {
      toast(err instanceof Error ? err.message : "The comparison could not be saved.", { bad: true });
    }
  }
  $("btnRunDiff").onclick = async () => {
    try {
      const base = await getLayout($("diffBase").value);
      const diff = compareRevisions(base.characteristics, S.chars);
      void saveComparison(S.name, base.drawing_revision, $("drawingRev").value, diff);
      S.diff = diff; $("diffCounts").hidden = false;
      $("diffUnchangedCount").textContent = diff.unchanged_count; $("diffAddedCount").textContent = diff.added_count; $("diffModifiedCount").textContent = diff.modified_count; $("diffRemovedCount").textContent = diff.removed_count;
      const row = (cls: string, tag: string, no: unknown, a: unknown, b: unknown) => `<tr><td><span class="tag ${cls}">${tag}</span></td><td class="c">${esc(no)}</td><td class="spec">${esc(a)}</td><td class="spec">${esc(b)}</td></tr>`;
      const rows = diff.modified.map((m) => row("mod", "Modified", m.balloon_no, m.prev_spec, m.new_spec)).concat(diff.added.map((c) => row("add", "Added", c.balloon_no, "", c.specification)), diff.removed.map((c) => row("rem", "Removed", c.balloon_no, c.specification, ""))).join("");
      $("diffDetailsContainer").innerHTML = rows ? `<table><thead><tr><th>Change</th><th class="c">Balloon</th><th>Earlier</th><th>Now</th></tr></thead><tbody>${rows}</tbody></table>` : "<p>No differences.</p>";
      $("btnApplyDiff").hidden = locked();
    } catch (err) { fail(err); }
  };
  $("btnApplyDiff").onclick = () => {
    if (!S.diff) return;
    const no = new Map([...S.diff.unchanged, ...S.diff.added, ...S.diff.modified.map((m) => m.item)].map((c) => [c.id, c.balloon_no]));
    S.chars.forEach((c) => { const n = no.get(c.id); if (n != null) c.balloon_no = n; }); S.chars.sort((a, b) => a.balloon_no - b.balloon_no);
    S.dirty = true; $("revisionModal").close(); refresh(); toast("Balloon numbers carried over.");
  };

  const layoutBody = () => ({ drawing_name: S.name, drawing_revision: $("drawingRev").value.trim() || "A", layout_revision: $("layoutRev").value.trim() || "1.0", characteristics: S.chars, summary: { image_clean: S.clean ?? "", balloon_radius: S.radius, quality_score: S.result?.quality_score ?? null, mfg_score: S.result?.mfg_score ?? null, quality: S.result?.quality ?? null, manufacturability: S.result?.manufacturability ?? null, reader: S.result?.reader ?? null } });
  async function saveDraft() {
    if (!(await needUser("save layouts"))) return;
    try { const l = await saveLayout(layoutBody(), "Draft"); S.layoutId = l.layout_id; S.dirty = false; refresh(); toast("Draft saved."); } catch (err) { fail(err); }
  }
  async function openLayouts() {
    if (!(await needUser("see your saved layouts"))) return;
    try {
      const list = await listLayouts();
      $("layoutsBody").innerHTML = list.length ? `<table><thead><tr><th>Drawing</th><th>Rev</th><th>Layout</th><th>Status</th><th>Updated</th><th></th></tr></thead><tbody>${list.map((l) => `<tr><td>${esc(l.drawing_name)}</td><td>${esc(l.drawing_revision)}</td><td>${esc(l.layout_revision)}</td><td>${esc(l.status)}${l.approved_by ? `<span class="sub">${esc(l.approved_by)}</span>` : ""}</td><td>${esc(new Date(l.updated_at).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }))}</td><td class="r"><button class="btn sm" data-open="${esc(l.layout_id)}">Open</button></td></tr>`).join("")}</tbody></table>` : '<p class="muted">Nothing saved yet. Use Save draft to keep your work.</p>';
      $("layoutsModal").showModal();
    } catch (err) { fail(err); }
  }
  on($("layoutsBody"), "click", async (e) => {
    const b = e.target.closest("[data-open]"); if (!b || !confirmReplace()) return;
    try {
      const l = await getLayout(b.dataset.open);
      if (!l.summary.image_clean) throw new Error("This layout was saved without its drawing, so it can only be used for comparison.");
      $("layoutsModal").close(); S.source = null;
      await show({ name: l.drawing_name, image: l.summary.image_clean, radius: l.summary.balloon_radius ?? 18, chars: l.characteristics, result: l.summary, status: l.status, layoutId: l.layout_id, rev: l.drawing_revision, layoutRev: l.layout_revision });
    } catch (err) { fail(err); }
  });

  function openVerificationModal() {
    const left = S.chars.filter((c) => !c.verified).length, g = $("gateStatus");
    g.classList.toggle("ok", !left && !!S.chars.length); g.textContent = !S.chars.length ? "There are no characteristics to release." : left ? `${left} of ${S.chars.length} characteristics are not verified. Verify them all before release.` : `All ${S.chars.length} characteristics are verified.`;
    $("btnRelease").disabled = !!left || !S.chars.length; $("gateNext").hidden = !left; $("verificationModal").showModal();
  }
  $("gateNext").onclick = () => { $("verificationModal").close(); S.filter = "open"; const c = S.chars.find((c) => !c.verified); if (c) selectCharacteristic(c.id, { centre: true }); };
  $("btnRelease").onclick = async () => {
    const name = $("inspectorNameInput").value.trim(); if (!name) { $("inspectorNameInput").focus(); toast("Enter the inspector name to release.", { bad: true }); return; }
    const problem = releaseProblem(S.chars, name); if (problem) { toast(problem, { bad: true }); return; }
    if (!(await needUser("release layouts"))) return;
    try {
      const body = layoutBody();
      const l = await saveLayout({ ...body, summary: { ...body.summary, release_notes: $("approvalNotesInput").value.trim() } }, "Released", name);
      S.status = l.status; S.layoutId = l.layout_id; S.dirty = false; $("verificationModal").close(); refresh();
      toast(`Layout ${l.layout_revision} released by ${l.approved_by}.`, { action: "Start new layout revision", run: newRevision });
    } catch (err) { fail(err); }
  };
  function newRevision() { const [a, b] = $("layoutRev").value.split("."); $("layoutRev").value = `${a}.${(+b || 0) + 1}`; S.status = "Draft"; S.layoutId = null; S.dirty = true; S.chars.forEach((c) => { c.verified = false; }); refresh(); }
  for (const id of ["layoutRev", "drawingRev"]) on($(id), "change", () => { if (locked()) { S.status = "Draft"; S.chars.forEach((c) => { c.verified = false; }); toast("New draft started from the released layout."); } S.layoutId = null; S.dirty = true; refresh(); });

  /* ── export ── */
  const closeMenu = () => { $("exportDropdown").hidden = true; $("btnExport").setAttribute("aria-expanded", "false"); };
  $("btnExport").onclick = () => { $("exportDropdown").hidden = !$("exportDropdown").hidden; $("btnExport").setAttribute("aria-expanded", String(!$("exportDropdown").hidden)); };
  on(document, "click", (e) => { if (!e.target.closest?.(".menu")) closeMenu(); });
  on($("exportDropdown"), "click", async (e) => {
    const kind = e.target.closest("[data-export]")?.dataset.export; if (!kind || !S.img) return; closeMenu();
    const base = S.name.replace(/\.[^.]+$/, ""), drawingRevision = $("drawingRev").value, layoutRevision = $("layoutRev").value;
    try {
      if (kind === "json") { downloadBlob(new Blob([JSON.stringify({ drawing_name: S.name, drawing_revision: drawingRevision, layout_revision: layoutRevision, status: S.status, characteristics: S.chars }, null, 2)], { type: "application/json" }), `inspection_${base}.json`); await logExport("JSON", S.status === "Released"); return; }
      // An export is marked approved only from the released, locked copy
      let characteristics = S.chars, approver: string | null = null;
      if (locked() && S.layoutId) { const l = await getLayout(S.layoutId); if (l.status === "Released") { characteristics = l.characteristics; approver = l.approved_by; } }
      const input = { drawingName: S.name, drawingRevision, layoutRevision, characteristics, approver };
      if (kind === "excel") downloadBlob(await buildExcel(input), `AS9102_Form3_${base}.xlsx`);
      else downloadBlob(await buildPdf({ ...input, balloonedImage: { dataUrl: renderBallooned(S.img, characteristics, S.radius), width: S.img.width, height: S.img.height } }), `Inspection_Layout_${base}.pdf`);
      await logExport(kind === "excel" ? "Excel" : "PDF", approver !== null);
      if (!locked()) toast("Exported as a draft. Release the layout to export it as approved.");
    } catch (err) { console.error(err); toast("The export could not be created.", { bad: true }); }
  });
  /** Records an export after its file has been downloaded. A failed record is reported, but the file is kept. */
  async function logExport(format: ExportFormat, released: boolean) {
    try {
      await recordExport({ drawingName: S.name, drawingRevision: $("drawingRev").value, layoutRevision: $("layoutRev").value, released, format });
    } catch (err) {
      toast(err instanceof Error ? err.message : "The export could not be logged.", { bad: true });
    }
  }

  /* ── wiring ── */
  const pickFile = (f: File | undefined) => { if (f) void openSource({ file: f }); };
  $("fileInput").onchange = (e: any) => pickFile(e.target.files[0]);
  $("emptyUpload").onclick = () => $("fileInput").click(); $("emptySample").onclick = $("btnSamples").onclick = openSamples;
  $("btnAutoBalloon").onclick = () => runInspectionAnalysis(); $("btnChecks").onclick = openQualityModal; $("btnRevision").onclick = openRevisionModal; $("btnLayouts").onclick = openLayouts; $("btnSave").onclick = saveDraft; $("btnGate").onclick = openVerificationModal;
  $("zoomIn").onclick = () => zoomCentre(1.25); $("zoomOut").onclick = () => zoomCentre(0.8); $("zoomFit").onclick = resetZoom;
  $("toggleBalloons").onchange = $("toggleGrid").onchange = redrawCanvas;
  $("btnAdd").onclick = () => setAdding(!S.adding); $("btnRenumber").onclick = renumberCharacteristics; $("btnDelete").onclick = deleteSelectedChar;
  $("btnVerifyChar").onclick = () => toggleVerify(S.sel, true); $("edPrev").onclick = () => step(-1); $("edNext").onclick = () => step(1);
  for (const t of ["dragover", "dragenter"]) on(stage, t, (e) => { e.preventDefault(); stage.classList.add("drop"); });
  on(stage, "dragleave", (e) => { if (!stage.contains(e.relatedTarget)) stage.classList.remove("drop"); });
  on(stage, "drop", (e) => { e.preventDefault(); stage.classList.remove("drop"); pickFile(e.dataTransfer.files[0]); });
  on(document, "keydown", (e: KeyboardEvent) => {
    if (e.key === "Escape") { setAdding(false); closeMenu(); }
    const active = document.activeElement as HTMLInputElement | null;
    if (e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]") || (active && /INPUT|SELECT|TEXTAREA/.test(active.tagName) && active.type !== "checkbox")) return;
    const keys: Record<string, () => void> = { j: () => step(1), k: () => step(-1), v: () => { if (S.sel != null) toggleVerify(S.sel, true); }, "/": () => $("tableSearch").focus(), "+": () => zoomCentre(1.25), "=": () => zoomCentre(1.25), "-": () => zoomCentre(0.8), 0: resetZoom };
    const run = keys[e.key];
    if (run) { e.preventDefault(); run(); }
  });
  on(window, "beforeunload", (e) => { if (S.dirty) e.preventDefault(); });
  const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };
  const theme = (t: string) => { document.documentElement.dataset["theme"] = t; store.set("pivot-theme", t); };
  theme(store.get("pivot-theme") || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"));
  $("btnTheme").onclick = () => theme(document.documentElement.dataset["theme"] === "dark" ? "light" : "dark");
  refresh();

  return () => { abort.abort(); resize.disconnect(); if (frame) cancelAnimationFrame(frame); };
}
