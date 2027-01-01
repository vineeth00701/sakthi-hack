// Callout parsing and metrology rules, ported from the Python
// characteristic_extractor.py and dimension_reader.py (classify, clean_text).
import type { Box, Characteristic, Detection, ParsedSpec, ReadState } from "./types";

const NUM = "(?:\\d+(?:\\.\\d+)?|\\.\\d+)";
const TOL = `(?:\\s*±\\s*${NUM}°?|\\s*\\+\\s*${NUM}\\s*/?\\s*-\\s*${NUM}|\\s*/\\s*${NUM})?`;
const GDT_CHARS = "⌖⊥∥⏥⌒⌓◎↗⌰○⌭∠⏤";
const GDT_FRAME = new RegExp(`^[${GDT_CHARS}]`);
const CALLOUT = new RegExp(
  `^(?:\\((?<refval>[^()]+)\\)|\\[(?<basicval>[^\\[\\]]+)\\]|` +
    `(?:(?<count>\\d{1,3})\\s*X\\s*)?` +
    `(?:TYP\\s*|PCD\\s*|(?<cbore>⌴)\\s*|(?<csink>⌵)\\s*)*` +
    `(?:(?<cham>CHAM\\s*)?(?<sym>SØ|SR|CR|Ø|R|□|M|RA|RZ)?\\s*(?<num>${NUM})(?<deg>°)?${TOL}` +
    `(?:\\s*X\\s*(?<second>${NUM})(?<deg2>°)?)?(?:\\s*-?\\s*(?<tclass>\\d[A-Z]{1,2}))?)` +
    `(?:\\s*↧\\s*(?<depth>${NUM}))?` +
    `(?:\\s*(?:[µΜμ]M|UM|IN|INCH|MM|TYP|PCD|THRU|ALL|DEEP|REF|MAX|MIN|HOLES|\\(REF\\)))*)$`,
);
const CHAMFER = new RegExp(`^${NUM} X ${NUM}°$`);

/** Removes leader-line remnants and tidies spacing. */
export function cleanText(text: string): string {
  let t = text.toUpperCase().trim();
  t = t.replace(/^[-.,:=/+\s]+/, "");
  t = t.replace(/[-.,:=/+\s]+$/, "");
  t = t.replace(/(?<=\d)\s*X\s*(?=[ØR□MC])/g, "X ");
  t = t.replace(/([Ø□⌴⌵])\s+(?=\d)/g, "$1");
  t = t.replace(/\bR\s+(?=\d)/g, "R");
  return t.replace(/\s+/g, " ");
}

const SYMBOL_TYPES: Record<string, string> = {
  Ø: "Diameter",
  SØ: "SphericalDiameter",
  R: "Radius",
  SR: "SphericalRadius",
  CR: "ControlledRadius",
  "□": "Square",
  M: "Thread",
  RA: "SurfaceFinish",
  RZ: "SurfaceFinish",
};

/** The characteristic type, or null if the text is not a dimension. */
export function classify(text: string): string | null {
  if (!text) return null;
  if (GDT_FRAME.test(text)) return "GD&T";
  // "1 X 45°" is a chamfer; "2X 45°" is two 45° angles
  if (CHAMFER.test(text)) return "Chamfer";
  const g = CALLOUT.exec(text)?.groups;
  if (!g) return null;
  if (g["refval"] !== undefined) {
    const inner = g["refval"].trim();
    return /\d/.test(inner) ? (classify(inner) ?? "LinearDimensioning") : null;
  }
  if (g["basicval"] !== undefined) {
    const inner = g["basicval"].trim();
    return /\d/.test(inner) ? (classify(inner) ?? "LinearDimensioning") : null;
  }
  const num = g["num"];
  if (num === undefined || parseFloat(num) === 0) return null;
  if (/^0\d/.test(num)) return null;
  const sym = g["sym"];
  if (g["cbore"]) return "Counterbore";
  if (g["csink"]) return "Countersink";
  if (g["cham"] || (g["second"] && sym !== "M")) return "Chamfer";
  if (g["deg"]) return !sym && parseFloat(num) <= 360 ? "Angular" : null;
  return sym ? (SYMBOL_TYPES[sym] ?? null) : "LinearDimensioning";
}

export const TOOL_RECOMMENDATIONS = {
  tight_diam: "Digital Micrometer / Bore Gauge (Resolution: 0.001 mm)",
  std_diam: "Dial Bore Gauge / Vernier Caliper (Resolution: 0.01 mm)",
  tight_linear: "CMM (Coordinate Measuring Machine) / Height Gauge",
  std_linear: "Digital Vernier Caliper (Resolution: 0.01 mm)",
  radius: "Radius Gauge / Optical Profile Projector",
  surface_finish: "Surface Roughness Profilometer (Ra probe)",
  gdt: "CMM with GD&T Software Evaluation Package",
  angular: "Universal Bevel Protractor / Optical Comparator",
  thread: "Thread Plug / Ring Gauge",
} as const;

// ISO 2768-1:1989 class m, Table 1: (over, up to and including, ± mm)
const ISO_2768_M_LINEAR: [number, number, number][] = [
  [0.5, 6, 0.1],
  [6, 30, 0.2],
  [30, 120, 0.3],
  [120, 400, 0.5],
  [400, 1000, 0.8],
  [1000, 2000, 1.2],
  [2000, 4000, 2.0],
];
// Table 2, broken edges: used for chamfers
const ISO_2768_M_EDGE: [number, number, number][] = [
  [0.5, 3, 0.2],
  [3, 6, 0.5],
  [6, Infinity, 1.0],
];
// Table 3 depends on the shorter leg, which a 2D reader does not know.
// This is the value for legs over 10 and up to 50 mm.
const ISO_2768_M_ANGLE = 0.5;

const NON_CHARACTERISTIC_TYPES = new Set(["DataInfo", "PartTitle", "NumberOf"]);
export const REVIEW_CONFIDENCE = 0.8;
const round4 = (v: number) => +v.toFixed(4);

/** ISO 2768-m deviation, or null where the standard gives no value. */
export function generalTolerance(
  nominal: number,
  kind: "linear" | "angle" | "chamfer" = "linear",
): number | null {
  if (kind === "angle") return ISO_2768_M_ANGLE;
  const table = kind === "chamfer" ? ISO_2768_M_EDGE : ISO_2768_M_LINEAR;
  if (nominal === 0.5) return table[0]?.[2] ?? null;
  return table.find(([lo, hi]) => lo < nominal && nominal <= hi)?.[2] ?? null;
}

export function gridZone(x: number, y: number, width: number, height: number): string {
  if (width <= 0 || height <= 0) return "A-1";
  const col = Math.max(0, Math.min(Math.floor((x / width) * 4), 3));
  const row = Math.max(0, Math.min(Math.floor((y / height) * 4), 3));
  return `${"ABCD".charAt(row)}-${col + 1}`;
}

/** Splits "2X Ø16 ↧20" into quantity 2, "Ø16" and depth 20. */
function stripModifiers(text: string, symbolType: string) {
  let body = text
    .replaceAll(",", ".")
    .replaceAll("⌀", "Ø")
    .replaceAll("ø", "Ø")
    .replaceAll("Φ", "Ø")
    .replaceAll("@", "Ø");
  // A reader that lacks Ø reads "Ø16" as "016"
  if (symbolType.toLowerCase().includes("diameter")) {
    body = body.replace(/(?<![\d.])[0O](?=\d)/g, "Ø");
  }
  let quantity = 1;
  const count = /^\s*[RØ]?(\d{1,3})(?:\s*[Xx]\s*(?=[^\d\s])|[Xx]\s+(?=\d))/.exec(body);
  if (count && parseInt(count[1] ?? "0", 10) > 0) {
    quantity = parseInt(count[1] ?? "1", 10);
    body = body.slice(count[0].length);
  }
  let depth: number | null = null;
  const deep = /↧\s*(\d+\.?\d*)/.exec(body);
  if (deep) {
    depth = parseFloat(deep[1] ?? "");
    body = body.slice(0, deep.index);
  }
  return { quantity, body, depth };
}

/**
 * Parses a callout into nominal, tolerances and limits.
 *   "Ø25 ±0.05"     -> 25, +0.05 / -0.05
 *   "50 +0.1/-0.05" -> 50, +0.1 / -0.05
 *   "2X Ø16 ↧20"    -> 16, quantity 2, depth 20, ISO 2768-m tolerance
 *   "M8X1.25"       -> thread, checked by gauge, no ± limits
 *   "Ra 1.6"        -> maximum 1.6 µm
 * tolerance_source says whether limits came from the drawing or the standard.
 */
export function parseSpecification(rawText: string, symbolType = ""): ParsedSpec {
  const text = String(rawText ?? "").trim();
  const result: ParsedSpec = {
    specification: text || "N/A",
    nominal: null,
    upper_tol: 0,
    lower_tol: 0,
    upper_limit: null,
    lower_limit: null,
    unit: "mm",
    is_critical: false,
    quantity: 1,
    depth: null,
    tolerance_source: "none",
  };
  if (!text) return result;

  const kind = symbolType.toLowerCase();
  const isReference = /^\s*\([^()]+\)\s*$/.test(text) || /\bREF\b/i.test(text);
  const isBasic = /^\s*\[[^[\]]+\]\s*$/.test(text);
  const isGdt = kind.includes("gd&t") || GDT_FRAME.test(text);

  if (isGdt) {
    const tolMatch = new RegExp(`(${NUM})`).exec(text);
    const tolVal = tolMatch ? parseFloat(tolMatch[1] ?? "") : null;
    result.nominal = tolVal;
    result.upper_limit = tolVal;
    result.lower_limit = 0;
    result.tolerance_source = "gdt";
    result.is_critical = tolVal !== null && tolVal <= 0.02;
    return result;
  }

  const strippedText = text
    .replace(/^\s*([([])(.*)([)\]])\s*$/, "$2")
    .replace(/\(?\bREF\b\)?/gi, "")
    .trim();
  const { quantity, body, depth } = stripModifiers(strippedText, symbolType);
  result.quantity = quantity;
  result.depth = depth;

  if (/\b(?:IN|INCH|INCHES)\b|"/i.test(strippedText)) result.unit = "in";

  const setLimits = (nominal: number, upper: number, lower: number, source: string) => {
    result.nominal = nominal;
    result.upper_tol = upper;
    result.lower_tol = lower;
    result.tolerance_source = source;
    result.upper_limit = round4(nominal + upper);
    result.lower_limit = round4(nominal + lower);
  };

  // Surface roughness: the callout is a maximum
  const rough = new RegExp(`\\bR[aAzZ]\\s*(${NUM})`).exec(body);
  if (rough || kind.includes("surface") || kind.includes("finish")) {
    const value = rough ?? new RegExp(`(${NUM})`).exec(body);
    if (value) {
      const v = parseFloat(value[1] ?? "");
      result.nominal = v;
      result.upper_limit = v;
      result.lower_limit = 0;
      result.unit = "µm";
      result.tolerance_source = "drawing";
    }
    return result;
  }

  // Threads are accepted by plug or ring gauge
  const thread = /\bM\s*(\d+\.?\d*)/.exec(body);
  if (thread) {
    result.nominal = parseFloat(thread[1] ?? "");
    result.tolerance_source = "gauge";
    return result;
  }

  const number = `(${NUM})`;
  const isAngle =
    kind.includes("angle") ||
    kind.includes("angular") ||
    new RegExp(`^\\s*${number}\\s*°`).test(body);
  if (isAngle) result.unit = "°";

  // 0. Reference or Basic dimensions carry no direct ± inspection tolerance
  if (isReference || isBasic) {
    const plainVal = new RegExp(number).exec(body);
    if (plainVal) {
      result.nominal = parseFloat(plainVal[1] ?? "");
      result.tolerance_source = isBasic ? "basic" : "reference";
    }
    return result;
  }

  // 1. Symmetric tolerance (±)
  const pm = new RegExp(`${number}\\s*°?\\s*(?:±|\\+\\/-)\\s*${number}`).exec(body);
  if (pm) {
    const nom = parseFloat(pm[1] ?? "");
    const tol = parseFloat(pm[2] ?? "");
    setLimits(nom, tol, -tol, "drawing");
    result.is_critical = tol <= 0.02;
    return result;
  }

  // 2. Asymmetric / unilateral tolerance (+X/-Y)
  const asym = new RegExp(`${number}\\s*°?\\s*\\+\\s*${number}\\s*\\/?\\s*-\\s*${number}`).exec(
    body,
  );
  if (asym) {
    const nom = parseFloat(asym[1] ?? "");
    const utol = parseFloat(asym[2] ?? "");
    const ltol = -parseFloat(asym[3] ?? "");
    setLimits(nom, utol, ltol, "drawing");
    const band = Math.abs(utol - ltol);
    result.is_critical = band <= 0.04;
    return result;
  }

  // 3. Limit dimensions (MAX/MIN, e.g. 25.05/24.95)
  const limits = new RegExp(`${number}\\s*°?\\s*\\/\\s*${number}`).exec(body);
  if (limits) {
    const a = parseFloat(limits[1] ?? "");
    const b = parseFloat(limits[2] ?? "");
    const hi = Math.max(a, b);
    const lo = Math.min(a, b);
    const nom = round4((hi + lo) / 2);
    const tol = round4((hi - lo) / 2);
    setLimits(nom, tol, -tol, "drawing");
    result.upper_limit = hi;
    result.lower_limit = lo;
    result.is_critical = round4(hi - lo) <= 0.04;
    return result;
  }

  // 4. Untoleranced dimension: ISO 2768-m
  const plain = new RegExp(number).exec(body);
  if (plain) {
    const nom = parseFloat(plain[1] ?? "");
    const tol = generalTolerance(
      nom,
      isAngle ? "angle" : kind.includes("chamfer") ? "chamfer" : "linear",
    );
    if (tol === null)
      result.nominal = nom; // no general tolerance exists for this size
    else setLimits(nom, tol, -tol, "ISO 2768-m");
  }
  return result;
}

/** A characteristic is never "ready" while essential data is missing. */
export function assess(parsed: ParsedSpec, confidence: number): [ReadState, string] {
  if (parsed.nominal === null)
    return ["incomplete", "No value could be read. Enter it from the drawing."];
  if (parsed.tolerance_source === "none") {
    return ["incomplete", "No tolerance on the drawing, and ISO 2768-m gives none for this size."];
  }
  if (confidence < REVIEW_CONFIDENCE) {
    return [
      "review",
      `Low reading confidence (${Math.round(confidence * 100)}%). Compare with the drawing.`,
    ];
  }
  if (parsed.tolerance_source === "reference") {
    return ["ready", "Reference dimension for information only; no inspection tolerance applied."];
  }
  if (parsed.tolerance_source === "basic") {
    return ["ready", "Basic dimension; tolerance is controlled by its associated GD&T frame."];
  }
  if (parsed.tolerance_source === "gdt") {
    return [
      "review",
      "GD&T frame extracted; verify symbol, datum references and tolerance zone on the drawing.",
    ];
  }
  if (parsed.unit === "°" && parsed.tolerance_source === "ISO 2768-m") {
    return [
      "ready",
      "ISO 2768-m angle tolerance assumes the shorter leg is over 10 and up to 50 mm.",
    ];
  }
  return ["ready", ""];
}

export function recommendTool(
  charType: string,
  parsed: Pick<ParsedSpec, "upper_tol" | "lower_tol">,
): string {
  const t = (charType || "").toLowerCase();
  const band = Math.abs(parsed.upper_tol - parsed.lower_tol);
  if (t.includes("thread")) return TOOL_RECOMMENDATIONS.thread;
  if (t.includes("chamfer")) return TOOL_RECOMMENDATIONS.angular;
  if (
    t.includes("diameter") ||
    t.includes("hole") ||
    t.includes("counterbore") ||
    t.includes("countersink")
  ) {
    return band <= 0.03 ? TOOL_RECOMMENDATIONS.tight_diam : TOOL_RECOMMENDATIONS.std_diam;
  }
  if (t.includes("radius")) return TOOL_RECOMMENDATIONS.radius;
  if (t.includes("surface") || t.includes("finish")) return TOOL_RECOMMENDATIONS.surface_finish;
  if (t.includes("gd&t") || t.includes("datum") || t.includes("position"))
    return TOOL_RECOMMENDATIONS.gdt;
  if (t.includes("angle") || t.includes("angular")) return TOOL_RECOMMENDATIONS.angular;
  return band <= 0.04 ? TOOL_RECOMMENDATIONS.tight_linear : TOOL_RECOMMENDATIONS.std_linear;
}

/** Used when an inspector edits a row: re-reads one callout. */
export function parseCallout(specification: string, type = "") {
  const kind = classify(cleanText(specification)) || type || "LinearDimensioning";
  const parsed = parseSpecification(specification, kind);
  const [read_state, read_reason] = assess(parsed, 1);
  return {
    ...parsed,
    type: kind,
    suggested_tool: recommendTool(kind, parsed),
    read_state,
    read_reason,
  };
}

/** Turns detections into sequentially numbered inspection characteristics. */
export function buildCharacteristics(
  found: Detection[],
  width: number,
  height: number,
): Characteristic[] {
  const out: Characteristic[] = [];
  for (const sym of found) {
    const type = sym.type || "LinearDimensioning";
    if (NON_CHARACTERISTIC_TYPES.has(type)) continue;
    const no = out.length + 1;
    const value = String(sym.value ?? "").trim();
    const bbox = sym.bbox.map((v) => Math.trunc(v)) as Box;
    const cx = Math.trunc((bbox[0] + bbox[2]) / 2);
    const cy = Math.trunc((bbox[1] + bbox[3]) / 2);
    const parsed = parseSpecification(value, type);
    const [read_state, read_reason] = assess(parsed, sym.confidence);
    out.push({
      id: no,
      balloon_no: no,
      type,
      description: `${type} feature`,
      raw_ocr: value,
      specification: parsed.specification !== "N/A" ? parsed.specification : `Feature ${no}`,
      nominal: parsed.nominal,
      upper_tol: parsed.upper_tol,
      lower_tol: parsed.lower_tol,
      upper_limit: parsed.upper_limit,
      lower_limit: parsed.lower_limit,
      unit: parsed.unit,
      is_critical: parsed.is_critical,
      suggested_tool: recommendTool(type, parsed),
      actual_measurement: null,
      pass_fail: "Pending",
      view: sym.view ?? "General View",
      zone: gridZone(cx, cy, width, height),
      confidence: +sym.confidence.toFixed(3),
      bbox,
      center: [cx, cy],
      verified: false,
      notes: "",
      quantity: parsed.quantity,
      depth: parsed.depth,
      tolerance_source: parsed.tolerance_source,
      read_state,
      read_reason,
      ...(sym.source ? { source: sym.source } : {}),
    });
  }
  return out;
}
