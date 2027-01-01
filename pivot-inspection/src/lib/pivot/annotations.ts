// Annotation records for verified drawing labels: schema, validation, YOLO export.
// Pure functions only. A record is verified only when a person sets verified: true with a name and time.
import { z } from "zod";

import type { Box } from "./types";

/** Canonical classes, in the order of ml/classes.yaml. Changing this order changes the YOLO class ids. */
export const ANNOTATION_CLASSES = [
  "dimension_linear",
  "dimension_diameter",
  "dimension_radius",
  "dimension_angular",
  "dimension_chamfer",
  "thread_callout",
  "surface_finish",
  "gdt_frame",
  "datum_symbol",
  "hole_modifier",
  "view_region",
  "detail_callout",
] as const;
export type AnnotationClass = (typeof ANNOTATION_CLASSES)[number];

const DIMENSION_CLASSES = new Set<AnnotationClass>([
  "dimension_linear",
  "dimension_diameter",
  "dimension_radius",
  "dimension_angular",
  "dimension_chamfer",
]);

export const UNITS = ["mm", "in", "°"] as const;

/** One step in a label's verification history. Never deleted, so an edit cannot erase an earlier check. */
export interface VerificationEvent {
  action: "verified" | "unverified" | "invalidated";
  /** Display name typed or taken from the account. */
  by: string | null;
  /** Authenticated Supabase user id when the event was made while signed in. */
  user_id: string | null;
  at: string;
  /** Why the event happened, for "invalidated": the label was edited. */
  reason: string | null;
}

/** Where a label came from. AI suggestions are never labels; an accepted suggestion is "ai_accepted". */
/**
 * manual:      typed by a person.
 * ai_accepted: an AI suggestion accepted without any human edit. Not reviewed.
 * ai_reviewed: an AI suggestion that a person then edited. Reviewed, but still not verified ground truth.
 */
export type LabelOrigin = "manual" | "ai_accepted" | "ai_reviewed";

export interface Annotation {
  id: string;
  /** File name of the drawing in the dataset manifest. */
  drawing_id: string;
  /** SHA-256 of the drawing file, so a label cannot attach to a different file. */
  drawing_sha256: string;
  class: AnnotationClass;
  /** Exact text as printed on the drawing. */
  text: string;
  /** Pixels on the original image: x1, y1, x2, y2. */
  bbox: Box;
  nominal: number | null;
  upper_tol: number | null;
  lower_tol: number | null;
  unit: (typeof UNITS)[number] | null;
  verified: boolean;
  verified_by: string | null;
  verified_at: string | null;
  /** Verifier's authenticated user id, when the verification was made while signed in. */
  verified_user_id?: string | null;
  notes: string;
  origin?: LabelOrigin;
  history?: VerificationEvent[];
}

const verificationEventSchema = z.object({
  action: z.enum(["verified", "unverified", "invalidated"]),
  by: z.string().nullable(),
  user_id: z.string().nullable(),
  at: z.string(),
  reason: z.string().nullable(),
});

const annotationSchema = z.object({
  id: z.string().min(1),
  drawing_id: z.string().min(1),
  drawing_sha256: z.string().regex(/^[0-9a-f]{64}$/),
  class: z.enum(ANNOTATION_CLASSES),
  text: z.string(),
  bbox: z.tuple([z.number(), z.number(), z.number(), z.number()]),
  nominal: z.number().nullable(),
  upper_tol: z.number().nullable(),
  lower_tol: z.number().nullable(),
  unit: z.enum(UNITS).nullable(),
  verified: z.boolean(),
  verified_by: z.string().nullable(),
  verified_at: z.string().nullable(),
  verified_user_id: z.string().nullable().optional(),
  notes: z.string().default(""),
  origin: z.enum(["manual", "ai_accepted", "ai_reviewed"]).optional(),
  history: z.array(verificationEventSchema).optional(),
});

/** Parses a label file. Throws with a readable message on a structural error. */
export function parseAnnotations(json: unknown): Annotation[] {
  return z.array(annotationSchema).parse(json) as Annotation[];
}

export interface ManifestImage {
  file: string;
  width: number;
  height: number;
  sha256: string;
  split: "train" | "val" | "test";
}

export interface Issue {
  annotation_id: string;
  code: string;
  message: string;
}

export interface ValidationReport {
  errors: Issue[];
  warnings: Issue[];
  verified: number;
  unverified: number;
  valid: boolean;
}

const iou = (a: Box, b: Box) => {
  const inter =
    Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) *
    Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
  if (inter === 0) return 0;
  const area = (x: Box) => Math.max(0, x[2] - x[0]) * Math.max(0, x[3] - x[1]);
  return inter / Math.max(area(a) + area(b) - inter, 1);
};

/** The first number printed in the text, or null. Used to check the text against the nominal value. */
export function leadingNumber(text: string): number | null {
  const match = text.replace(",", ".").match(/-?\d+(?:\.\d+)?/);
  return match ? Number(match[0]) : null;
}

/**
 * Checks label records against the manifest and engineering rules. Errors make the file unusable
 * for evaluation or training. Warnings are reviewed by a person, and are never fixed automatically.
 */
export function validateAnnotations(
  annotations: Annotation[],
  manifest: ManifestImage[],
): ValidationReport {
  const errors: Issue[] = [];
  const warnings: Issue[] = [];
  const byFile = new Map(manifest.map((m) => [m.file, m]));
  const ids = new Set<string>();
  const err = (a: Annotation, code: string, message: string) =>
    errors.push({ annotation_id: a.id, code, message });
  const warn = (a: Annotation, code: string, message: string) =>
    warnings.push({ annotation_id: a.id, code, message });

  for (const a of annotations) {
    if (ids.has(a.id)) err(a, "duplicate_id", `Annotation id "${a.id}" is used more than once.`);
    ids.add(a.id);

    const image = byFile.get(a.drawing_id);
    if (!image) {
      err(a, "unknown_drawing", `"${a.drawing_id}" is not in the dataset manifest.`);
    } else {
      if (image.sha256 !== a.drawing_sha256)
        err(a, "sha_mismatch", "The drawing file does not match its recorded SHA-256.");
      const [x1, y1, x2, y2] = a.bbox;
      if (!(x2 > x1 && y2 > y1)) err(a, "bad_box", "The box must have x2 > x1 and y2 > y1.");
      if (x1 < 0 || y1 < 0 || x2 > image.width || y2 > image.height)
        err(
          a,
          "box_outside_drawing",
          `The box lies outside the ${image.width} × ${image.height} drawing.`,
        );
    }

    if (!a.text.trim()) err(a, "empty_text", "Exact text is required.");
    if (a.upper_tol !== null && a.lower_tol !== null && a.upper_tol < a.lower_tol)
      err(a, "tolerance_order", "The upper tolerance is below the lower tolerance.");
    if (a.nominal !== null && a.unit === null)
      err(a, "missing_unit", "A nominal value needs a unit.");
    if (a.nominal === null && a.unit !== null)
      err(a, "unit_without_value", "A unit is set but there is no nominal value.");

    if (DIMENSION_CLASSES.has(a.class) && a.verified && a.nominal === null)
      err(a, "dimension_without_value", "A verified dimension needs its nominal value.");
    if (
      DIMENSION_CLASSES.has(a.class) &&
      a.nominal !== null &&
      a.upper_tol === null &&
      a.lower_tol === null
    )
      warn(a, "no_tolerance", "No tolerance recorded. Check whether the drawing states one.");

    const printed = leadingNumber(a.text);
    if (
      DIMENSION_CLASSES.has(a.class) &&
      a.nominal !== null &&
      printed !== null &&
      Math.abs(printed - a.nominal) > 1e-9
    )
      warn(
        a,
        "text_value_differs",
        `The text starts with ${printed}, but the nominal is ${a.nominal}.`,
      );

    if (a.verified && (!a.verified_by?.trim() || !a.verified_at))
      err(a, "unsigned_verification", "A verified label needs verified_by and verified_at.");
  }

  // Duplicates: the same class and text at almost the same place on the same drawing
  const sorted = [...annotations].sort((x, y) => x.drawing_id.localeCompare(y.drawing_id));
  for (let i = 0; i < sorted.length; i++) {
    for (let j = i + 1; j < sorted.length; j++) {
      const a = sorted[i];
      const b = sorted[j];
      if (!a || !b || a.drawing_id !== b.drawing_id) break;
      if (a.class === b.class && a.text === b.text && iou(a.bbox, b.bbox) >= 0.9)
        warn(b, "duplicate", `Same class and text as "${a.id}" at the same place.`);
    }
  }

  const verified = annotations.filter((a) => a.verified).length;
  return {
    errors,
    warnings,
    verified,
    unverified: annotations.length - verified,
    valid: errors.length === 0,
  };
}

/**
 * YOLO label lines for verified annotations only. Unverified records are never exported.
 * Each drawing maps to its lines: "class x_centre y_centre width height", normalised to 0..1.
 */
export function toYoloLabels(
  annotations: Annotation[],
  manifest: ManifestImage[],
): Map<string, string[]> {
  const sizes = new Map(manifest.map((m) => [m.file, m]));
  const out = new Map<string, string[]>();
  for (const a of annotations) {
    if (!a.verified) continue;
    const image = sizes.get(a.drawing_id);
    if (!image) continue;
    const [x1, y1, x2, y2] = a.bbox;
    const cx = (x1 + x2) / 2 / image.width;
    const cy = (y1 + y2) / 2 / image.height;
    const w = (x2 - x1) / image.width;
    const h = (y2 - y1) / image.height;
    const index = ANNOTATION_CLASSES.indexOf(a.class);
    const line = [index, cx, cy, w, h]
      .map((v, i) => (i === 0 ? String(v) : v.toFixed(6)))
      .join(" ");
    const lines = out.get(a.drawing_id) ?? [];
    lines.push(line);
    out.set(a.drawing_id, lines);
  }
  return out;
}

/** Counts by class and by verification state, for the dataset status display. */
export function summariseAnnotations(annotations: Annotation[]) {
  const byClass: Record<string, { verified: number; unverified: number }> = {};
  for (const c of ANNOTATION_CLASSES) byClass[c] = { verified: 0, unverified: 0 };
  for (const a of annotations) {
    const row = byClass[a.class];
    if (!row) continue;
    if (a.verified) row.verified += 1;
    else row.unverified += 1;
  }
  return {
    total: annotations.length,
    verified: annotations.filter((a) => a.verified).length,
    unverified: annotations.filter((a) => !a.verified).length,
    byClass,
  };
}
