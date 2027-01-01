// Annotation editor for the dataset. Local files only: the drawing, the dataset manifest, an optional
// draft, and optional AI suggestions. Nothing is sent to a server. Rules live in src/lib/pivot/annotation-editor.ts.
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import {
  ANNOTATION_CLASSES,
  UNITS,
  leadingNumber,
  validateAnnotations,
  type Annotation,
  type AnnotationClass,
  type ManifestImage,
} from "@/lib/pivot/annotations";
import {
  acceptSuggestion,
  actionForKey,
  addLabel,
  deleteLabel,
  drawingProgress,
  exportVerified,
  fromDraft,
  moveLabel,
  rejectSuggestion,
  resizeLabel,
  splitProgress,
  startDrawing,
  toDraft,
  unverifyLabel,
  updateLabel,
  verifyLabel,
  type Corner,
  type EditorState,
  type Suggestion,
} from "@/lib/pivot/annotation-editor";
import type { Box } from "@/lib/pivot/types";

type Mode = "select" | "draw" | "pan";
type Drag =
  | { kind: "draw"; start: [number, number]; now: [number, number] }
  | { kind: "move"; id: string; last: [number, number] }
  | { kind: "resize"; id: string; corner: Corner }
  | { kind: "pan"; last: [number, number] };

const CLASS_LABEL: Record<AnnotationClass, string> = {
  dimension_linear: "Linear dimension",
  dimension_diameter: "Diameter",
  dimension_radius: "Radius",
  dimension_angular: "Angular",
  dimension_chamfer: "Chamfer",
  thread_callout: "Thread",
  surface_finish: "Surface finish",
  gdt_frame: "GD&T frame",
  datum_symbol: "Datum",
  hole_modifier: "Hole modifier",
  view_region: "View region",
  detail_callout: "Detail callout",
};

const sha256Hex = async (file: File) => {
  const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
};

const numberOrNull = (v: string): number | null => {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

const download = (name: string, data: unknown) => {
  const blob = new Blob([JSON.stringify(data, null, 2) + "\n"], { type: "application/json" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  URL.revokeObjectURL(url);
};

export function AnnotationEditor() {
  const [manifest, setManifest] = useState<ManifestImage[] | null>(null);
  const [state, setState] = useState<EditorState>({});
  const [drawingId, setDrawingId] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("select");
  const [drawClass, setDrawClass] = useState<AnnotationClass>("dimension_linear");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [verifier, setVerifier] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "error"; text: string } | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const stageRef = useRef<HTMLDivElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const say = (kind: "ok" | "error", text: string) => setMessage({ kind, text });
  const open = drawingId ? state[drawingId] : undefined;
  const labels = open?.labels ?? [];
  const selectedLabel = labels.find((l) => l.id === selected) ?? null;
  const report = useMemo(
    () => (open ? validateAnnotations(open.labels, manifest ?? []) : null),
    [open, manifest],
  );
  const progress = useMemo(
    () => (manifest ? drawingProgress(state, manifest) : []),
    [state, manifest],
  );
  const splits = useMemo(
    () => (manifest ? splitProgress(state, manifest) : null),
    [state, manifest],
  );

  useEffect(
    () => () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    },
    [imageUrl],
  );

  const readJson = async (file: File) => JSON.parse(await file.text()) as unknown;

  async function loadManifest(file: File) {
    try {
      const json = (await readJson(file)) as { images?: ManifestImage[] };
      if (!Array.isArray(json.images)) throw new Error("No images list in this file.");
      setManifest(json.images);
      say("ok", `Dataset manifest loaded: ${json.images.length} drawings.`);
    } catch (e) {
      say("error", `Could not read the manifest: ${(e as Error).message}`);
    }
  }

  async function openDrawingFile(file: File) {
    if (!manifest) return say("error", "Load the dataset manifest first.");
    try {
      const sha = await sha256Hex(file);
      const image = manifest.find((m) => m.file === file.name && m.sha256 === sha);
      if (!image) {
        const byHash = manifest.find((m) => m.sha256 === sha);
        return say(
          "error",
          byHash
            ? `This file matches "${byHash.file}" in the manifest, but has a different name. Rename the file to match.`
            : `This file is not in the dataset manifest (SHA-256 does not match). It was not opened.`,
        );
      }
      const bitmap = await createImageBitmap(file);
      if (bitmap.width !== image.width || bitmap.height !== image.height) {
        bitmap.close();
        return say(
          "error",
          `Size ${bitmap.width}×${bitmap.height} does not match the manifest (${image.width}×${image.height}).`,
        );
      }
      bitmap.close();
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      setImageUrl(URL.createObjectURL(file));
      setSize({ w: image.width, h: image.height });
      setState((s) => startDrawing(s, image));
      setDrawingId(image.file);
      setSelected(null);
      setZoom(1);
      setPan([0, 0]);
      say("ok", `Opened ${image.file}.`);
    } catch (e) {
      say("error", `Could not open the drawing: ${(e as Error).message}`);
    }
  }

  async function loadDraft(file: File) {
    if (!manifest) return say("error", "Load the dataset manifest first.");
    try {
      const r = fromDraft(await readJson(file), manifest);
      if (!r.ok) return say("error", r.reason);
      setState(r.state);
      say("ok", `Draft loaded: ${Object.keys(r.state).length} drawings.`);
    } catch (e) {
      say("error", `Could not read the draft: ${(e as Error).message}`);
    }
  }

  async function loadSuggestions(file: File) {
    if (!manifest) return say("error", "Load the dataset manifest first.");
    try {
      const raw = (await readJson(file)) as {
        drawing_id: string;
        class: string;
        text: string;
        bbox: Box;
        confidence: number;
      }[];
      let added = 0;
      setState((s) => {
        let next = s;
        for (const p of raw) {
          const image = manifest.find((m) => m.file === p.drawing_id);
          if (!image) continue;
          next = startDrawing(next, image);
          const d = next[p.drawing_id];
          if (!d) continue;
          const cls = ANNOTATION_CLASSES.find((c) => c === p.class);
          if (!cls) continue;
          const sug: Suggestion = {
            id: `s-${p.drawing_id}-${d.suggestions.length + d.labels.length}-${added}`,
            drawing_id: p.drawing_id,
            class: cls,
            text: p.text,
            bbox: p.bbox,
            confidence: p.confidence,
            source: "ai",
          };
          next = { ...next, [p.drawing_id]: { ...d, suggestions: [...d.suggestions, sug] } };
          added += 1;
        }
        return next;
      });
      say(
        "ok",
        `${added} AI suggestions added. They are not labels until you accept and verify them.`,
      );
    } catch (e) {
      say("error", `Could not read the suggestions: ${(e as Error).message}`);
    }
  }

  const apply = (r: ReturnType<typeof addLabel>) => {
    if (r.ok) setState(r.state);
    else say("error", r.reason);
    return r;
  };

  // Pointer positions in image pixels, from the displayed image rectangle (already includes zoom and pan).
  const toImage = (clientX: number, clientY: number): [number, number] => {
    const rect = imgRef.current?.getBoundingClientRect();
    if (!rect || !size) return [0, 0];
    return [
      ((clientX - rect.left) / rect.width) * size.w,
      ((clientY - rect.top) / rect.height) * size.h,
    ];
  };

  function onPointerDown(e: ReactPointerEvent) {
    if (!drawingId || !size) return;
    if (e.button === 1 || spaceHeld || mode === "pan") {
      setDrag({ kind: "pan", last: [e.clientX, e.clientY] });
      return;
    }
    const [x, y] = toImage(e.clientX, e.clientY);
    if (mode === "draw") {
      setDrag({ kind: "draw", start: [x, y], now: [x, y] });
    } else {
      setSelected(null);
    }
  }

  function onBoxPointerDown(e: ReactPointerEvent, id: string) {
    e.stopPropagation();
    setSelected(id);
    if (mode === "draw") return;
    const [x, y] = toImage(e.clientX, e.clientY);
    setDrag({ kind: "move", id, last: [x, y] });
  }

  function onHandlePointerDown(e: ReactPointerEvent, id: string, corner: Corner) {
    e.stopPropagation();
    setSelected(id);
    setDrag({ kind: "resize", id, corner });
  }

  function onPointerMove(e: ReactPointerEvent) {
    if (!drag || !drawingId) return;
    if (drag.kind === "pan") {
      const dx = e.clientX - drag.last[0];
      const dy = e.clientY - drag.last[1];
      setPan(([px, py]) => [px + dx, py + dy]);
      setDrag({ kind: "pan", last: [e.clientX, e.clientY] });
      return;
    }
    const [x, y] = toImage(e.clientX, e.clientY);
    if (drag.kind === "draw") setDrag({ ...drag, now: [x, y] });
    if (drag.kind === "move") {
      const dx = Math.round(x - drag.last[0]);
      const dy = Math.round(y - drag.last[1]);
      if (dx === 0 && dy === 0) return;
      const r = moveLabel(state, drawingId, drag.id, dx, dy);
      if (r.ok) setState(r.state);
      setDrag({ ...drag, last: [drag.last[0] + dx, drag.last[1] + dy] });
    }
    if (drag.kind === "resize") {
      const r = resizeLabel(state, drawingId, drag.id, drag.corner, Math.round(x), Math.round(y));
      if (r.ok) setState(r.state);
    }
  }

  function onPointerUp() {
    if (drag?.kind === "draw" && drawingId) {
      const [x1, y1] = drag.start;
      const [x2, y2] = drag.now;
      const id = crypto.randomUUID();
      const r = addLabel(
        state,
        drawingId,
        [Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)],
        drawClass,
        id,
      );
      if (r.ok && r.state[drawingId]?.labels.some((l) => l.id === id)) {
        setState(r.state);
        setSelected(id);
        setMode("select");
      } else {
        say("error", "That box is too small. Drag a larger box.");
      }
    }
    setDrag(null);
  }

  function onWheel(e: ReactWheelEvent) {
    if (!drawingId) return;
    const next = Math.min(8, Math.max(0.25, zoom * (e.deltaY < 0 ? 1.1 : 0.9)));
    setZoom(next);
  }

  function setLabelField(patch: Parameters<typeof updateLabel>[3]) {
    if (!drawingId || !selected) return;
    const r = updateLabel(state, drawingId, selected, patch);
    if (r.ok) setState(r.state);
  }

  function doVerify() {
    if (!drawingId || !selected || !manifest) return;
    const r = verifyLabel(state, drawingId, selected, verifier, new Date().toISOString(), manifest);
    if (r.ok) {
      setState(r.state);
      say("ok", "Label verified.");
    } else say("error", r.reason);
  }

  function doDelete() {
    if (!drawingId || !selected) return;
    const r = deleteLabel(state, drawingId, selected);
    if (r.ok) {
      setState(r.state);
      setSelected(null);
    }
  }

  function nudge(action: string, step: number) {
    if (!drawingId || !selected) return;
    const dx = action === "nudge_left" ? -step : action === "nudge_right" ? step : 0;
    const dy = action === "nudge_up" ? -step : action === "nudge_down" ? step : 0;
    const r = moveLabel(state, drawingId, selected, dx, dy);
    if (r.ok) setState(r.state);
  }

  function nextUnverified() {
    const order = progress.filter((p) => p.unverified > 0).map((p) => p.drawing_id);
    if (order.length === 0) return say("ok", "No drawing has unverified labels.");
    const i = drawingId ? order.indexOf(drawingId) : -1;
    const next = order[(i + 1) % order.length];
    if (next) {
      const image = manifest?.find((m) => m.file === next);
      if (image) say("ok", `Next unverified drawing: ${image.file}. Open it from the file picker.`);
    }
  }

  // Keyboard shortcuts. Ignored while typing in a form field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, select, textarea")) return;
      if (e.code === "Space") setSpaceHeld(e.type === "keydown");
      if (e.type !== "keydown") return;
      const action = actionForKey(e.key, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
      if (!action) return;
      e.preventDefault();
      if (action === "save" && drawingId)
        download("annotation-draft.json", toDraft(state, new Date().toISOString()));
      else if (action === "draw") setMode("draw");
      else if (action === "select") setMode("select");
      else if (action === "escape") setSelected(null);
      else if (action === "delete") doDelete();
      else if (action === "verify") doVerify();
      else if (action === "unverify" && drawingId && selected)
        apply(unverifyLabel(state, drawingId, selected));
      else if (action === "next_unverified") nextUnverified();
      else if (action.startsWith("nudge")) nudge(action, e.shiftKey ? 10 : 1);
    };
    const keyup = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpaceHeld(false);
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", keyup);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", keyup);
    };
  });

  const exportLabels = () => {
    if (!manifest) return;
    const r = exportVerified(state, manifest);
    if (!r.ok) return say("error", `Export refused: ${r.reasons.join(" ")}`);
    download("verified-labels.json", r.annotations);
    say(
      "ok",
      `Exported ${r.annotations.length} verified labels. Put the file at ml/labels/annotations.json to evaluate.`,
    );
  };

  const statusFor = (l: Annotation) => (l.verified ? "verified" : "unverified");

  return (
    <div className="ae">
      <div className="ae-bar">
        <label className="btn sm">
          Dataset manifest
          <input
            hidden
            type="file"
            accept="application/json"
            onChange={(e) => e.target.files?.[0] && loadManifest(e.target.files[0])}
          />
        </label>
        <label className="btn sm">
          Open drawing
          <input
            hidden
            type="file"
            accept="image/png,image/jpeg,image/tiff"
            onChange={(e) => e.target.files?.[0] && openDrawingFile(e.target.files[0])}
          />
        </label>
        <label className="btn sm">
          Load draft
          <input
            hidden
            type="file"
            accept="application/json"
            onChange={(e) => e.target.files?.[0] && loadDraft(e.target.files[0])}
          />
        </label>
        <label className="btn sm">
          Load AI suggestions
          <input
            hidden
            type="file"
            accept="application/json"
            onChange={(e) => e.target.files?.[0] && loadSuggestions(e.target.files[0])}
          />
        </label>
        <button
          className="btn sm"
          disabled={!drawingId}
          onClick={() =>
            download("annotation-draft.json", toDraft(state, new Date().toISOString()))
          }
        >
          Save draft
        </button>
        <button className="btn sm go" disabled={!manifest} onClick={exportLabels}>
          Export verified labels
        </button>
      </div>

      {message && (
        <div className={`ae-msg ${message.kind}`} role="status">
          {message.text}
        </div>
      )}

      <div className="ae-body">
        <div className="ae-stage-wrap">
          <div className="ae-tools">
            <div className="ae-seg" role="group" aria-label="Tool">
              {(["select", "draw", "pan"] as Mode[]).map((m) => (
                <button
                  key={m}
                  className={`btn sm${mode === m ? " primary" : ""}`}
                  onClick={() => setMode(m)}
                  aria-pressed={mode === m}
                >
                  {m === "select" ? "Select (S)" : m === "draw" ? "Draw box (D)" : "Pan"}
                </button>
              ))}
            </div>
            <label className="ae-inline">
              Class for new box
              <select
                value={drawClass}
                onChange={(e) => setDrawClass(e.target.value as AnnotationClass)}
              >
                {ANNOTATION_CLASSES.map((c) => (
                  <option key={c} value={c}>
                    {CLASS_LABEL[c]}
                  </option>
                ))}
              </select>
            </label>
            <span className="ae-zoom">
              <button
                className="btn sm icon"
                aria-label="Zoom out"
                onClick={() => setZoom((z) => Math.max(0.25, z / 1.25))}
              >
                −
              </button>
              <span>{Math.round(zoom * 100)}%</span>
              <button
                className="btn sm icon"
                aria-label="Zoom in"
                onClick={() => setZoom((z) => Math.min(8, z * 1.25))}
              >
                +
              </button>
              <button
                className="btn sm"
                onClick={() => {
                  setZoom(1);
                  setPan([0, 0]);
                }}
              >
                Fit
              </button>
            </span>
          </div>

          <div
            ref={stageRef}
            className={`ae-stage${spaceHeld || mode === "pan" ? " grab" : ""}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
            onWheel={onWheel}
          >
            {!imageUrl || !size ? (
              <p className="ae-empty">
                Load the dataset manifest, then open one of its drawings. Files stay on this
                computer.
              </p>
            ) : (
              <div
                className="ae-canvas"
                style={{ transform: `translate(${pan[0]}px, ${pan[1]}px) scale(${zoom})` }}
              >
                <div
                  className="ae-image"
                  style={{ width: size.w, height: size.h, position: "relative" }}
                >
                  <img
                    ref={imgRef}
                    src={imageUrl}
                    alt={drawingId ?? "drawing"}
                    draggable={false}
                    width={size.w}
                    height={size.h}
                    style={{ display: "block", userSelect: "none" }}
                  />
                  <svg
                    className="ae-overlay"
                    viewBox={`0 0 ${size.w} ${size.h}`}
                    width={size.w}
                    height={size.h}
                  >
                    {open?.suggestions.map((s) => (
                      <rect
                        key={s.id}
                        x={s.bbox[0]}
                        y={s.bbox[1]}
                        width={s.bbox[2] - s.bbox[0]}
                        height={s.bbox[3] - s.bbox[1]}
                        className="ae-sug"
                        vectorEffect="non-scaling-stroke"
                      />
                    ))}
                    {labels.map((l) => (
                      <g
                        key={l.id}
                        className={`ae-box ${statusFor(l)}${l.id === selected ? " sel" : ""}`}
                      >
                        <rect
                          x={l.bbox[0]}
                          y={l.bbox[1]}
                          width={l.bbox[2] - l.bbox[0]}
                          height={l.bbox[3] - l.bbox[1]}
                          vectorEffect="non-scaling-stroke"
                          onPointerDown={(e) => onBoxPointerDown(e, l.id)}
                        />
                        {l.id === selected &&
                          (["nw", "ne", "sw", "se"] as Corner[]).map((c) => {
                            const x = c[1] === "w" ? l.bbox[0] : l.bbox[2];
                            const y = c[0] === "n" ? l.bbox[1] : l.bbox[3];
                            return (
                              <rect
                                key={c}
                                className="ae-handle"
                                x={x - 4 / zoom}
                                y={y - 4 / zoom}
                                width={8 / zoom}
                                height={8 / zoom}
                                onPointerDown={(e) => onHandlePointerDown(e, l.id, c)}
                              />
                            );
                          })}
                      </g>
                    ))}
                    {drag?.kind === "draw" && (
                      <rect
                        className="ae-draft"
                        x={Math.min(drag.start[0], drag.now[0])}
                        y={Math.min(drag.start[1], drag.now[1])}
                        width={Math.abs(drag.now[0] - drag.start[0])}
                        height={Math.abs(drag.now[1] - drag.start[1])}
                        vectorEffect="non-scaling-stroke"
                      />
                    )}
                  </svg>
                </div>
              </div>
            )}
          </div>
          <p className="ae-hint">
            Wheel: zoom · Space or middle button: pan · Arrows: nudge selected box (Shift: 10 px) ·
            Delete: remove · V: verify · U: unverify · N: next unverified · Ctrl+S: save draft
          </p>
        </div>

        <aside className="ae-side">
          <section>
            <h3>Progress</h3>
            {splits ? (
              <table className="ae-table">
                <thead>
                  <tr>
                    <th>Split</th>
                    <th>Drawings</th>
                    <th>Complete</th>
                    <th>In progress</th>
                    <th>Verified labels</th>
                  </tr>
                </thead>
                <tbody>
                  {(["train", "val", "test"] as const).map((s) => (
                    <tr key={s}>
                      <td>{s}</td>
                      <td>{splits[s].drawings}</td>
                      <td>{splits[s].complete}</td>
                      <td>{splits[s].in_progress}</td>
                      <td>{splits[s].verified_labels}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="ae-dim">Load the manifest to see progress.</p>
            )}
            {open && (
              <p className="ae-dim">
                This drawing: {labels.filter((l) => l.verified).length} verified,{" "}
                {labels.filter((l) => !l.verified).length} unverified, {open.suggestions.length} AI
                suggestions pending.
              </p>
            )}
          </section>

          <section>
            <h3>Verifier</h3>
            <input
              className="ae-input"
              placeholder="Your name (recorded with each verification)"
              value={verifier}
              onChange={(e) => setVerifier(e.target.value)}
            />
          </section>

          {open && open.suggestions.length > 0 && (
            <section>
              <h3>
                AI suggestions <span className="ae-dim">(not labels)</span>
              </h3>
              <ul className="ae-list">
                {open.suggestions.map((s) => (
                  <li key={s.id}>
                    <span>
                      {CLASS_LABEL[s.class]} “{s.text}” · {s.confidence.toFixed(2)}
                    </span>
                    <button
                      className="btn sm"
                      onClick={() =>
                        drawingId &&
                        apply(acceptSuggestion(state, drawingId, s.id, crypto.randomUUID()))
                      }
                    >
                      Accept
                    </button>
                    <button
                      className="btn sm danger"
                      onClick={() => drawingId && apply(rejectSuggestion(state, drawingId, s.id))}
                    >
                      Reject
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section>
            <h3>Labels {open ? `(${labels.length})` : ""}</h3>
            <ul className="ae-list">
              {labels.map((l) => (
                <li key={l.id} className={l.id === selected ? "on" : ""}>
                  <button className="ae-link" onClick={() => setSelected(l.id)}>
                    {CLASS_LABEL[l.class]} · {l.text || <em>no text</em>} ·{" "}
                    <span className={l.verified ? "ae-ok" : "ae-warn"}>
                      {l.verified ? "verified" : "unverified"}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
            {report && (report.errors.length > 0 || report.warnings.length > 0) && (
              <ul className="ae-issues">
                {report.errors.map((e, i) => (
                  <li key={`e${i}`} className="ae-err">
                    {e.annotation_id}: {e.message}
                  </li>
                ))}
                {report.warnings.map((w, i) => (
                  <li key={`w${i}`} className="ae-warnmsg">
                    {w.annotation_id}: {w.message}
                  </li>
                ))}
              </ul>
            )}
          </section>

          {selectedLabel && drawingId && (
            <section className="ae-form">
              <h3>Selected label</h3>
              <label>
                Class
                <select
                  value={selectedLabel.class}
                  onChange={(e) => setLabelField({ class: e.target.value as AnnotationClass })}
                >
                  {ANNOTATION_CLASSES.map((c) => (
                    <option key={c} value={c}>
                      {CLASS_LABEL[c]}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Exact text
                <input
                  value={selectedLabel.text}
                  onChange={(e) => setLabelField({ text: e.target.value })}
                />
              </label>
              <div className="ae-row">
                <label>
                  Nominal
                  <input
                    inputMode="decimal"
                    value={selectedLabel.nominal ?? ""}
                    onChange={(e) => setLabelField({ nominal: numberOrNull(e.target.value) })}
                  />
                </label>
                <label>
                  Upper tol.
                  <input
                    inputMode="decimal"
                    value={selectedLabel.upper_tol ?? ""}
                    onChange={(e) => setLabelField({ upper_tol: numberOrNull(e.target.value) })}
                  />
                </label>
                <label>
                  Lower tol.
                  <input
                    inputMode="decimal"
                    value={selectedLabel.lower_tol ?? ""}
                    onChange={(e) => setLabelField({ lower_tol: numberOrNull(e.target.value) })}
                  />
                </label>
                <label>
                  Unit
                  <select
                    value={selectedLabel.unit ?? ""}
                    onChange={(e) =>
                      setLabelField({ unit: (e.target.value || null) as Annotation["unit"] })
                    }
                  >
                    <option value="">—</option>
                    {UNITS.map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              {selectedLabel.text &&
                leadingNumber(selectedLabel.text) !== null &&
                selectedLabel.nominal !== null &&
                leadingNumber(selectedLabel.text) !== selectedLabel.nominal && (
                  <p className="ae-warnmsg">
                    The printed text starts with {leadingNumber(selectedLabel.text)}; the nominal is{" "}
                    {selectedLabel.nominal}. Check both against the drawing.
                  </p>
                )}
              <label>
                Notes
                <input
                  value={selectedLabel.notes}
                  onChange={(e) => setLabelField({ notes: e.target.value })}
                />
              </label>
              <div className="ae-actions">
                {selectedLabel.verified ? (
                  <button
                    className="btn sm"
                    onClick={() =>
                      drawingId && apply(unverifyLabel(state, drawingId, selectedLabel.id))
                    }
                  >
                    Unverify
                  </button>
                ) : (
                  <button className="btn sm go" onClick={doVerify}>
                    Verify
                  </button>
                )}
                <button className="btn sm danger" onClick={doDelete}>
                  Delete box
                </button>
              </div>
              {selectedLabel.verified && (
                <p className="ae-dim">
                  Verified by {selectedLabel.verified_by} at {selectedLabel.verified_at}
                </p>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}
