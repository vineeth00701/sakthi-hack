// Annotation editor for the dataset. Works on local files only: the manifest, a folder of drawings,
// a saved draft, and optional AI suggestions. Nothing is sent to a server. The only server-side identity
// is the signed-in account, used to record who verified a label. Rules: src/lib/pivot/annotation-editor.ts.
//
// Saving: "Save draft file" writes a JSON file you choose. Chrome and Edge confirm the write; other browsers
// download the file and say so. Browser code cannot write into the repository. An autosave copy is also kept
// in this browser's local storage so a reload does not lose work. It is not the saved draft.
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
  type WheelEvent as ReactWheelEvent,
} from "react";

import { useAuth } from "@/hooks/use-auth";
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
  checkHashes,
  datasetReadiness,
  deleteLabel,
  drawingProgress,
  exportVerified,
  fromDraft,
  moveLabel,
  nextIncompleteDrawing,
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
type Status = { kind: "info" | "saving" | "saved" | "failed" | "unsaved"; text: string };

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

const AUTOSAVE_PREFIX = "pivot-annotation-autosave:";

const hex = (buf: ArrayBuffer) =>
  Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, "0")).join("");

const numberOrNull = (v: string): number | null => {
  if (v.trim() === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

/** Writes a JSON file. Uses the File System Access API where available, so the write is confirmed. */
async function saveJson(suggestedName: string, data: unknown): Promise<Status> {
  const text = JSON.stringify(data, null, 2) + "\n";
  const picker = (
    window as unknown as { showSaveFilePicker?: (o: object) => Promise<FileSystemFileHandle> }
  ).showSaveFilePicker;
  try {
    if (picker) {
      const handle = await picker({
        suggestedName,
        types: [{ description: "JSON", accept: { "application/json": [".json"] } }],
      });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      return { kind: "saved", text: `Saved to ${handle.name}.` };
    }
    const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = suggestedName;
    a.click();
    URL.revokeObjectURL(url);
    return {
      kind: "info",
      text: `Download started for ${suggestedName}. This browser does not confirm the write; check your downloads folder.`,
    };
  } catch (e) {
    if ((e as Error).name === "AbortError")
      return { kind: "unsaved", text: "Save cancelled. Nothing was written." };
    return { kind: "failed", text: `Save failed: ${(e as Error).message}` };
  }
}

export function AnnotationEditor() {
  const auth = useAuth();
  const signedIn = Boolean(auth.userId);

  const [manifest, setManifest] = useState<ManifestImage[] | null>(null);
  const [manifestSha, setManifestSha] = useState<string | null>(null);
  const [state, setState] = useState<EditorState>({});
  const [savedSnapshot, setSavedSnapshot] = useState("{}");
  const [folder, setFolder] = useState<Map<string, File>>(new Map());
  const [drawingId, setDrawingId] = useState<string | null>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>("select");
  const [drawClass, setDrawClass] = useState<AnnotationClass>("dimension_linear");
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<[number, number]>([0, 0]);
  const [drag, setDrag] = useState<Drag | null>(null);
  const [spaceHeld, setSpaceHeld] = useState(false);
  const [status, setStatus] = useState<Status>({
    kind: "info",
    text: "Load the dataset manifest to begin.",
  });
  const [restorable, setRestorable] = useState<string | null>(null);
  const folderRef = useRef<HTMLInputElement>(null);
  const imgRef = useRef<HTMLImageElement>(null);

  const size = useMemo(() => {
    const image = manifest?.find((m) => m.file === drawingId);
    return image ? { w: image.width, h: image.height } : null;
  }, [manifest, drawingId]);
  const open = drawingId ? state[drawingId] : undefined;
  const labels = open?.labels ?? [];
  const selectedLabel = labels.find((l) => l.id === selected) ?? null;
  const report = useMemo(
    () => (open && manifest ? validateAnnotations(open.labels, manifest) : null),
    [open, manifest],
  );
  const progressById = useMemo(
    () => new Map((manifest ? drawingProgress(state, manifest) : []).map((p) => [p.drawing_id, p])),
    [state, manifest],
  );
  const splits = useMemo(
    () => (manifest ? splitProgress(state, manifest) : null),
    [state, manifest],
  );
  const readiness = useMemo(
    () => (manifest ? datasetReadiness(state, manifest) : null),
    [state, manifest],
  );
  const exportCheck = useMemo(
    () => (manifest ? exportVerified(state, manifest) : null),
    [state, manifest],
  );
  const dirty = JSON.stringify(state) !== savedSnapshot;

  // Warn before the tab closes while there are unsaved changes.
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  // Autosave to this browser (not the repository), debounced.
  useEffect(() => {
    if (!manifestSha || Object.keys(state).length === 0) return;
    const t = window.setTimeout(() => {
      try {
        localStorage.setItem(
          AUTOSAVE_PREFIX + manifestSha,
          JSON.stringify(toDraft(state, new Date().toISOString())),
        );
      } catch {
        setStatus({
          kind: "failed",
          text: "Autosave failed: browser storage is full or disabled. Save the draft file.",
        });
      }
    }, 400);
    return () => window.clearTimeout(t);
  }, [state, manifestSha]);

  useEffect(
    () => () => {
      if (imageUrl) URL.revokeObjectURL(imageUrl);
    },
    [imageUrl],
  );

  // The folder picker accepts a directory; set the attribute on the DOM node (React has no typed prop for it).
  useEffect(() => {
    folderRef.current?.setAttribute("webkitdirectory", "");
  }, []);

  async function loadManifest(file: File) {
    try {
      const text = await file.text();
      const json = JSON.parse(text) as { images?: ManifestImage[] };
      if (!Array.isArray(json.images)) throw new Error("no images list in this file");
      const sha = hex(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
      setManifest(json.images);
      setManifestSha(sha);
      const stored = localStorage.getItem(AUTOSAVE_PREFIX + sha);
      setRestorable(stored);
      setStatus({
        kind: "info",
        text: `Dataset manifest loaded: ${json.images.length} drawings.${stored ? " An autosaved draft exists for this manifest." : ""}`,
      });
    } catch (e) {
      setStatus({ kind: "failed", text: `Could not read the manifest: ${(e as Error).message}` });
    }
  }

  function restoreAutosave() {
    if (!restorable || !manifest) return;
    try {
      const r = fromDraft(JSON.parse(restorable), manifest);
      if (!r.ok) return setStatus({ kind: "failed", text: `Autosave not restored: ${r.reason}` });
      setState(r.state);
      setSavedSnapshot("{}");
      setRestorable(null);
      const names = Object.values(r.state).map(
        (d) => `${d.drawing_id} (${d.labels.length} labels)`,
      );
      setStatus({
        kind: "unsaved",
        text: `Autosave restored: ${names.join(", ")}. Choose the drawings folder and open a drawing to see its labels. It is not yet saved to a file.`,
      });
    } catch (e) {
      setStatus({ kind: "failed", text: `Autosave could not be read: ${(e as Error).message}` });
    }
  }

  async function loadDraft(file: File) {
    if (!manifest) return setStatus({ kind: "failed", text: "Load the dataset manifest first." });
    if (
      dirty &&
      !window.confirm("Loading a draft replaces the unsaved changes on screen. Continue?")
    )
      return;
    try {
      const r = fromDraft(JSON.parse(await file.text()), manifest);
      if (!r.ok) return setStatus({ kind: "failed", text: `Draft not loaded: ${r.reason}` });
      setState(r.state);
      setSavedSnapshot(JSON.stringify(r.state));
      setDrawingId(null);
      setImageUrl(null);
      setStatus({
        kind: "saved",
        text: `Draft loaded: ${Object.keys(r.state).length} drawings. Open a drawing from the list to continue.`,
      });
    } catch (e) {
      setStatus({ kind: "failed", text: `Draft not loaded: ${(e as Error).message}` });
    }
  }

  async function loadSuggestions(file: File) {
    if (!manifest) return setStatus({ kind: "failed", text: "Load the dataset manifest first." });
    try {
      const raw = JSON.parse(await file.text()) as {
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
          const cls = ANNOTATION_CLASSES.find((c) => c === p.class);
          if (!image || !cls) continue;
          next = startDrawing(next, image);
          const d = next[p.drawing_id];
          if (!d) continue;
          const sug: Suggestion = {
            id: `s-${crypto.randomUUID()}`,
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
      setStatus({
        kind: "info",
        text: `${added} AI suggestions added. They are not labels until you accept and verify them.`,
      });
    } catch (e) {
      setStatus({
        kind: "failed",
        text: `Could not read the suggestions: ${(e as Error).message}`,
      });
    }
  }

  function onFolderPicked(files: FileList | null) {
    const map = new Map<string, File>();
    for (const f of Array.from(files ?? []))
      if (/\.(png|jpe?g|tiff?)$/i.test(f.name)) map.set(f.name, f);
    setFolder(map);
    setStatus({ kind: "info", text: `${map.size} drawing files found in the folder.` });
  }

  /** Opens one drawing from the folder. Its SHA-256 and size are checked against the manifest first. */
  async function openDrawing(name: string) {
    if (!manifest) return setStatus({ kind: "failed", text: "Load the dataset manifest first." });
    if (
      dirty &&
      !window.confirm(
        "Open another drawing? Unsaved changes to the current drawing stay in this session only until you save the draft file.",
      )
    )
      return;
    const image = manifest.find((m) => m.file === name);
    const file = folder.get(name);
    if (!image) return setStatus({ kind: "failed", text: `"${name}" is not in the manifest.` });
    if (!file)
      return setStatus({
        kind: "failed",
        text: `"${name}" is not in the chosen folder. Choose the folder that holds it.`,
      });
    try {
      if (hex(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())) !== image.sha256)
        return setStatus({
          kind: "failed",
          text: `"${name}" does not match its SHA-256 in the manifest. It was not opened.`,
        });
      const bitmap = await createImageBitmap(file);
      const { width, height } = bitmap;
      bitmap.close();
      if (width !== image.width || height !== image.height)
        return setStatus({
          kind: "failed",
          text: `"${name}" is ${width}×${height}; the manifest says ${image.width}×${image.height}. It was not opened.`,
        });
      if (imageUrl) URL.revokeObjectURL(imageUrl);
      setImageUrl(URL.createObjectURL(file));
      setState((s) => startDrawing(s, image));
      setDrawingId(name);
      setSelected(null);
      setZoom(1);
      setPan([0, 0]);
      setStatus({ kind: dirty ? "unsaved" : "info", text: `Opened ${name}.` });
    } catch (e) {
      setStatus({ kind: "failed", text: `Could not open ${name}: ${(e as Error).message}` });
    }
  }

  async function openNextIncomplete() {
    if (!manifest) return;
    const next = nextIncompleteDrawing(state, manifest, drawingId);
    if (!next)
      return setStatus({
        kind: "info",
        text: "No unfinished drawing is left outside the locked test split.",
      });
    if (!folder.has(next))
      return setStatus({
        kind: "failed",
        text: `The next unfinished drawing is "${next}", which is not in the chosen folder.`,
      });
    await openDrawing(next);
  }

  const apply = (r: ReturnType<typeof addLabel>) => {
    if (r.ok) setState(r.state);
    else setStatus({ kind: "failed", text: r.reason });
    return r;
  };

  /** Pointer position in image pixels, from the displayed image rectangle (includes zoom and pan). */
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
    if (mode === "draw") {
      const [x, y] = toImage(e.clientX, e.clientY);
      setDrag({ kind: "draw", start: [x, y], now: [x, y] });
    } else setSelected(null);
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
      } else setStatus({ kind: "failed", text: "That box is too small. Drag a larger box." });
    }
    setDrag(null);
  }

  function onWheel(e: ReactWheelEvent) {
    if (!drawingId) return;
    setZoom((z) => Math.min(8, Math.max(0.25, z * (e.deltaY < 0 ? 1.1 : 0.9))));
  }

  function setLabelField(patch: Parameters<typeof updateLabel>[3]) {
    if (!drawingId || !selected) return;
    const r = updateLabel(state, drawingId, selected, patch);
    if (r.ok) setState(r.state);
  }

  /** Verification uses the signed-in account. A typed name is never accepted. */
  function doVerify() {
    if (!drawingId || !selected || !manifest) return;
    const r = verifyLabel(
      state,
      drawingId,
      selected,
      { name: auth.email ?? "", userId: auth.userId ?? null },
      new Date().toISOString(),
      manifest,
    );
    if (r.ok) {
      setState(r.state);
      setStatus({ kind: "unsaved", text: "Label verified. Save the draft file to keep it." });
    } else setStatus({ kind: "failed", text: r.reason });
  }

  function doUnverify() {
    if (!drawingId || !selected) return;
    apply(unverifyLabel(state, drawingId, selected));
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

  async function saveDraft() {
    if (Object.keys(state).length === 0)
      return setStatus({ kind: "info", text: "Nothing to save yet." });
    setStatus({ kind: "saving", text: "Saving draft file…" });
    const result = await saveJson(
      "annotation-draft.json",
      toDraft(state, new Date().toISOString()),
    );
    if (result.kind === "saved" || result.kind === "info") setSavedSnapshot(JSON.stringify(state));
    setStatus(result);
  }

  async function exportLabels() {
    if (!manifest) return;
    const r = exportVerified(state, manifest);
    if (!r.ok) return setStatus({ kind: "failed", text: `Export refused: ${r.reasons.join(" ")}` });
    setStatus({ kind: "saving", text: `Writing ${r.annotations.length} verified labels…` });
    const result = await saveJson("verified-labels.json", r.annotations);
    setStatus(
      result.kind === "saved" || result.kind === "info"
        ? { ...result, text: `${result.text} Put the file at ml/labels/annotations.json.` }
        : result,
    );
  }

  // Keyboard shortcuts. Ignored while typing in a form field.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement;
      if (target.closest("input, select, textarea")) return;
      if (e.code === "Space") {
        setSpaceHeld(e.type === "keydown");
        return;
      }
      if (e.type !== "keydown") return;
      const action = actionForKey(e.key, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
      if (!action) return;
      e.preventDefault();
      if (action === "save") void saveDraft();
      else if (action === "draw") setMode("draw");
      else if (action === "select") setMode("select");
      else if (action === "escape") setSelected(null);
      else if (action === "delete") doDelete();
      else if (action === "verify") doVerify();
      else if (action === "unverify") doUnverify();
      else if (action === "next_unverified") void openNextIncomplete();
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

  const hashProblems = manifest ? checkHashes(state, manifest) : [];
  const groups = {
    verified: labels.filter((l) => l.verified),
    reviewed: labels.filter((l) => !l.verified && l.origin !== "ai_accepted"),
    unreviewed: labels.filter((l) => !l.verified && l.origin === "ai_accepted"),
  };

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
          Drawings folder
          <input
            ref={folderRef}
            hidden
            type="file"
            multiple
            onChange={(e) => onFolderPicked(e.target.files)}
          />
        </label>
        <label className="btn sm">
          Load draft file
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
          disabled={!manifest || Object.keys(state).length === 0}
          onClick={() => void saveDraft()}
        >
          Save draft file
        </button>
        <button
          className="btn sm go"
          disabled={!exportCheck?.ok}
          onClick={() => void exportLabels()}
        >
          Export verified labels
        </button>
        <span className={`ae-state ${status.kind}`} role="status">
          {dirty && status.kind !== "saving" ? "● Unsaved changes. " : ""}
          {status.text}
        </span>
      </div>

      {restorable && (
        <div className="ae-msg info" role="status">
          An autosaved draft exists in this browser for this manifest.{" "}
          <button className="btn sm" onClick={restoreAutosave}>
            Restore autosave
          </button>{" "}
          <button className="btn sm" onClick={() => setRestorable(null)}>
            Ignore
          </button>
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
            className={`ae-stage${spaceHeld || mode === "pan" ? " grab" : ""}`}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerLeave={onPointerUp}
            onWheel={onWheel}
          >
            {!imageUrl || !size ? (
              <p className="ae-empty">
                Load the manifest, choose the drawings folder, then open a drawing from the list.
                Files stay on this computer.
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
                        className={`ae-box ${l.verified ? "verified" : "unverified"}${l.id === selected ? " sel" : ""}`}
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
            Delete: remove · V: verify · U: unverify · N: next unfinished drawing · Ctrl+S: save
            draft file
          </p>
        </div>

        <aside className="ae-side">
          <section>
            <h3>Drawings</h3>
            {!manifest ? (
              <p className="ae-dim">Load the manifest to list drawings.</p>
            ) : folder.size === 0 ? (
              <p className="ae-dim">Choose the drawings folder to open files.</p>
            ) : (
              <ul className="ae-list ae-drawings">
                {manifest.map((m) => {
                  const p = progressById.get(m.file);
                  const status =
                    p?.status === "complete"
                      ? "complete"
                      : p?.status === "in_progress"
                        ? "in progress"
                        : "not started";
                  return (
                    <li key={m.file} className={m.file === drawingId ? "on" : ""}>
                      <button
                        className="ae-link"
                        disabled={!folder.has(m.file)}
                        onClick={() => void openDrawing(m.file)}
                      >
                        {m.file}
                      </button>
                      <span className="ae-dim">
                        {m.split}
                        {m.split === "test" ? " (locked for tuning)" : ""} · {status}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {manifest && folder.size > 0 && (
              <button className="btn sm" onClick={() => void openNextIncomplete()}>
                Next unfinished drawing (N)
              </button>
            )}
          </section>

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
                    <th>Not started</th>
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
                      <td>{splits[s].not_started}</td>
                      <td>{splits[s].verified_labels}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : (
              <p className="ae-dim">Load the manifest to see progress.</p>
            )}
            {readiness && (
              <ul className="ae-issues">
                <li>
                  {readiness.missing.length} train and validation drawings have no verified label
                  yet.
                </li>
                {readiness.invalid.length > 0 && (
                  <li className="ae-err">
                    {readiness.invalid.length} labels have validation errors.
                  </li>
                )}
                {readiness.duplicates.length > 0 && (
                  <li className="ae-warnmsg">
                    {readiness.duplicates.length} labels look like duplicates.
                  </li>
                )}
                {hashProblems.length > 0 && (
                  <li className="ae-err">
                    {hashProblems.length} drawings fail the manifest check.
                  </li>
                )}
              </ul>
            )}
          </section>

          <section>
            <h3>Verification</h3>
            {signedIn ? (
              <p className="ae-dim">
                Signed in as {auth.email}. Each verification records this account and the time.
              </p>
            ) : (
              <p className="ae-warnmsg">Sign in to verify labels. A typed name is not accepted.</p>
            )}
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
            <LabelGroup
              title="Verified ground truth"
              items={groups.verified}
              selected={selected}
              onPick={setSelected}
            />
            <LabelGroup
              title="Human-reviewed, not verified"
              items={groups.reviewed}
              selected={selected}
              onPick={setSelected}
            />
            <LabelGroup
              title="AI-accepted, not reviewed"
              items={groups.unreviewed}
              selected={selected}
              onPick={setSelected}
            />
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
                  <button className="btn sm" onClick={doUnverify}>
                    Unverify
                  </button>
                ) : (
                  <button className="btn sm go" disabled={!signedIn} onClick={doVerify}>
                    Verify
                  </button>
                )}
                <button className="btn sm danger" onClick={doDelete}>
                  Delete box
                </button>
              </div>
              {selectedLabel.verified && (
                <p className="ae-dim">
                  Verified by {selectedLabel.verified_by} at {selectedLabel.verified_at}.
                </p>
              )}
              {(selectedLabel.history?.length ?? 0) > 0 && (
                <details>
                  <summary className="ae-dim">
                    Verification history ({selectedLabel.history?.length})
                  </summary>
                  <ol className="ae-history">
                    {selectedLabel.history?.map((h, i) => (
                      <li key={i}>
                        {h.at} · {h.action}
                        {h.by ? ` · ${h.by}` : ""}
                        {h.reason ? ` · ${h.reason}` : ""}
                      </li>
                    ))}
                  </ol>
                </details>
              )}
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function LabelGroup({
  title,
  items,
  selected,
  onPick,
}: {
  title: string;
  items: Annotation[];
  selected: string | null;
  onPick: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <div className="ae-group">
      <h4>
        {title} ({items.length})
      </h4>
      <ul className="ae-list">
        {items.map((l) => (
          <li key={l.id} className={l.id === selected ? "on" : ""}>
            <button className="ae-link" onClick={() => onPick(l.id)}>
              {CLASS_LABEL[l.class]} · {l.text || <em>no text</em>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}
