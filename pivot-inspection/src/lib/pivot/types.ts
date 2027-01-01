export type Box = [number, number, number, number];
export type Point = [number, number];
export type ReadState = "ready" | "review" | "incomplete";

export interface Characteristic {
  id: number;
  balloon_no: number;
  type: string;
  description: string;
  raw_ocr: string;
  specification: string;
  nominal: number | null;
  upper_tol: number;
  lower_tol: number;
  upper_limit: number | null;
  lower_limit: number | null;
  unit: string;
  is_critical: boolean;
  suggested_tool: string;
  actual_measurement: number | null;
  pass_fail: "Pending" | "Pass" | "Fail";
  view: string;
  zone: string;
  confidence: number;
  bbox: Box;
  center: Point;
  balloon_pos?: Point;
  verified: boolean;
  notes: string;
  quantity: number;
  depth: number | null;
  tolerance_source: string;
  read_state: ReadState;
  read_reason: string;
  source?: string;
}

/** One callout found on a drawing, before it becomes a characteristic. */
export interface Detection {
  type: string;
  value: string;
  confidence: number;
  bbox: Box;
  view?: string;
  source?: string;
}

export interface ParsedSpec {
  specification: string;
  nominal: number | null;
  upper_tol: number;
  lower_tol: number;
  upper_limit: number | null;
  lower_limit: number | null;
  unit: string;
  is_critical: boolean;
  quantity: number;
  depth: number | null;
  tolerance_source: string;
}
