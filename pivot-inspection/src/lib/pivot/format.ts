// Display helpers shared by the landing page and My History. They format
// values the metrology rules already produced and never recompute them.
import type { Characteristic } from "./types";

export const TYPE_LABELS: Record<string, string> = {
  LinearDimensioning: "Linear",
  Diameter: "Diameter",
  Radius: "Radius",
  Angular: "Angle",
  Chamfer: "Chamfer",
  Square: "Square",
  Thread: "Thread",
  SurfaceFinish: "Surface finish",
  "GD&T": "GD&T",
  SphericalDiameter: "Spherical diameter",
  SphericalRadius: "Spherical radius",
  ControlledRadius: "Controlled radius",
  ArcLength: "Arc length",
};

export const fmt = (v: unknown) => (v == null || v === "" ? "–" : String(+(+(v as number)).toFixed(4)));

/** The acceptance limits as the workspace table prints them. */
export function limitsOf(c: Pick<Characteristic, "lower_limit" | "upper_limit" | "tolerance_source" | "type" | "unit">): string {
  if (c.lower_limit == null) return c.tolerance_source === "gauge" ? "Gauge" : "–";
  if (c.type === "SurfaceFinish") return `max ${fmt(c.upper_limit)}`;
  return `${fmt(c.lower_limit)} – ${fmt(c.upper_limit)}${c.unit === "°" ? "°" : ""}`;
}

export const when = (iso: string) => new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" });
