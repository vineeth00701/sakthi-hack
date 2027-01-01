import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { readDrawing } from "./analyze.server";

// Signed-in only: each call uses the project's AI credits.
export const analyzeDrawing = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d) =>
    z.object({ image: z.string().startsWith("data:image/jpeg;base64,").max(8_000_000) }).parse(d),
  )
  .handler(async ({ data }) => readDrawing(data.image));
