// Reads dimension callouts from a drawing with the Lovable AI Gateway.
// Replaces the Python reader (EasyOCR + dimension_ocr.pt), which cannot run here.
import {
  GatewayError,
  PaymentRequiredError,
  RateLimitError,
  streamResponse,
} from "@lovable.dev/ai-gateway";

export interface RawItem {
  text: string;
  category: "dimension" | "gdt" | "surface_finish";
  /** Normalised 0-1000: [x1, y1, x2, y2] */
  box: [number, number, number, number];
  confidence: number;
}
export type ReadResult =
  { ok: true; items: RawItem[]; other_text: string[] } | { ok: false; error: string };

const INSTRUCTIONS = `You read 2D mechanical engineering drawings for first-article inspection.
Find every dimension callout an inspector must measure: linear dimensions, diameters, radii, angles, chamfers, threads (including tolerance classes like 6H/6g), counterbores, countersinks, limit dimensions, basic dimensions [X], reference dimensions (X), surface roughness values (Ra/Rz), and geometric tolerance (GD&T) frames.

For each callout return:
- text: exactly what is printed, on one line, including any quantity prefix, tolerance, datum references, and depth. Use these symbols: Ø for diameter, R for radius, ° for degrees, ± for plus/minus, ↧ for depth, ⌴ for counterbore, ⌵ for countersink, □ for square, X between a quantity and a value (for example "2X Ø16 ↧20", "50 +0.1/-0.05", "25 ±0.05", "25.05/24.95", "[50]", "(40)", "1 X 45°", "M8X1.25-6H", "Ra 1.6", "Rz 6.3", "⌖ | Ø0.05 | A | B | C"). For GD&T frames use: ⌖ position, ⊥ perpendicularity, ∥ parallelism, ⏥ flatness, ⏤ straightness, ○ circularity, ⌭ cylindricity, ∠ angularity, ⌒ profile of a line, ⌓ profile of a surface, ↗ circular runout, ⌰ total runout. Use a dot as the decimal separator and ASCII hyphen "-" for minus signs. Never invent or complete a value you cannot read.
- category: "gdt" for a feature control frame, "surface_finish" for a roughness symbol, otherwise "dimension".
- box: a tight box around the callout text only (not the dimension line or arrows), as x1, y1, x2, y2 on a 0-1000 scale where 0,0 is the top-left corner of the image and 1000,1000 is the bottom-right.
- confidence: 0 to 1, how sure you are of the text. Use below 0.8 whenever any character, decimal point, or symbol is unclear.

Watch carefully for common engineering drawing OCR ambiguities: 0 vs O, 1 vs I, 5 vs S, Ø vs 0, decimal point vs noise specks, and ± vs separate signs.
Report each distinct callout location exactly once (do not duplicate). Text reads in any direction; rotated text still counts.
Do not report the title block, border zone letters and numbers, view names, scale, sheet numbers, part numbers or general notes as callouts. Put that other text, as printed, in other_text.`;

const SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["items", "other_text"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["text", "category", "x1", "y1", "x2", "y2", "confidence"],
        properties: {
          text: { type: "string" },
          category: { type: "string", enum: ["dimension", "gdt", "surface_finish"] },
          x1: { type: "number" },
          y1: { type: "number" },
          x2: { type: "number" },
          y2: { type: "number" },
          confidence: { type: "number" },
        },
      },
    },
    other_text: { type: "array", items: { type: "string" } },
  },
};

function explain(error: unknown): string {
  if (error instanceof PaymentRequiredError) {
    return "The AI reader is out of credits. Add credits in Lovable, then try again. You can still add balloons by hand.";
  }
  if (error instanceof RateLimitError)
    return "The AI reader is busy. Wait a moment, then press Auto-balloon again.";
  if (error instanceof GatewayError) {
    console.error("[analyze] gateway error", error.code, error.httpStatus, error.ids);
    return "The AI reader could not read this drawing. You can add balloons by hand, or try again.";
  }
  console.error("[analyze] unexpected error", error);
  return "The drawing could not be read.";
}

export async function readDrawing(imageDataUrl: string): Promise<ReadResult> {
  try {
    const stream = await streamResponse({
      model: "openai/gpt-6-astra",
      instructions: INSTRUCTIONS,
      input: [
        {
          role: "user",
          content: [
            { type: "input_text", text: "Read every callout on this drawing and return JSON." },
            { type: "input_image", image_url: imageDataUrl, detail: "high" },
          ],
        },
      ],
      text: {
        format: { type: "json_schema", name: "drawing_callouts", schema: SCHEMA, strict: true },
      },
    });
    let text = "";
    let completed = false;
    for await (const event of stream) {
      if (event.type === "response.output_text.delta") text += event.delta;
      else if (event.type === "response.completed") completed = true;
    }
    if (!completed)
      return { ok: false, error: "The AI reader stopped before it finished. Try again." };
    const parsed = JSON.parse(text) as {
      items: {
        text: string;
        category: RawItem["category"];
        x1: number;
        y1: number;
        x2: number;
        y2: number;
        confidence: number;
      }[];
      other_text: string[];
    };
    const clamp = (v: number) => Math.max(0, Math.min(1000, Number(v) || 0));
    const items = parsed.items
      .map((i): RawItem => ({
        text: String(i.text),
        category: i.category,
        box: [
          clamp(Math.min(i.x1, i.x2)),
          clamp(Math.min(i.y1, i.y2)),
          clamp(Math.max(i.x1, i.x2)),
          clamp(Math.max(i.y1, i.y2)),
        ],
        confidence: Math.max(0, Math.min(1, Number(i.confidence) || 0)),
      }))
      .filter((i) => i.box[2] > i.box[0] && i.box[3] > i.box[1]);
    return { ok: true, items, other_text: parsed.other_text.map(String) };
  } catch (error) {
    return { ok: false, error: explain(error) };
  }
}
