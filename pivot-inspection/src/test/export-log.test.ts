import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  user: null as null | { id: string; email: string },
  inserts: [] as { table: string; row: Record<string, unknown> }[],
  error: null as null | { message: string },
}));

vi.mock("@/integrations/supabase/client", () => ({
  supabase: {
    auth: {
      getSession: async () => ({ data: { session: db.user ? { user: db.user } : null } }),
    },
    from: (table: string) => ({
      insert: (row: Record<string, unknown>) => {
        db.inserts.push({ table, row });
        return Promise.resolve({ error: db.error });
      },
    }),
  },
}));

import { buildExportRecord, recordExport } from "@/lib/pivot/export-log";

const event = {
  drawingName: "  Bracket.pdf ",
  drawingRevision: "B",
  layoutRevision: "1.2",
  released: false,
  format: "Excel" as const,
};

beforeEach(() => {
  db.user = null;
  db.inserts = [];
  db.error = null;
});

describe("buildExportRecord", () => {
  it("trims the drawing name and builds the same layout key the saved layouts use", () => {
    const row = buildExportRecord(event);
    expect(row.drawing_name).toBe("Bracket.pdf");
    expect(row.layout_key).toBe("Bracket.pdf | B | 1.2");
    expect(row.layout_revision).toBe("1.2");
    expect(row.export_format).toBe("Excel");
  });

  it("records an export of an unapproved layout as Draft", () => {
    expect(buildExportRecord({ ...event, released: false }).layout_status).toBe("Draft");
  });

  it("records an export of a released layout as Released", () => {
    expect(buildExportRecord({ ...event, released: true }).layout_status).toBe("Released");
  });

  it("refuses to build a record without a drawing name", () => {
    expect(() => buildExportRecord({ ...event, drawingName: "   " })).toThrow("no drawing name");
  });

  it("keeps the three formats the database accepts", () => {
    for (const format of ["Excel", "PDF", "JSON"] as const) {
      expect(buildExportRecord({ ...event, format }).export_format).toBe(format);
    }
  });
});

describe("recordExport", () => {
  it("saves nothing and reports false when nobody is signed in", async () => {
    await expect(recordExport(event)).resolves.toBe(false);
    expect(db.inserts).toHaveLength(0);
  });

  it("inserts one row for the signed-in user and reports true", async () => {
    db.user = { id: "user-1", email: "a@example.com" };
    await expect(recordExport({ ...event, released: true, format: "PDF" })).resolves.toBe(true);
    expect(db.inserts).toHaveLength(1);
    expect(db.inserts[0]).toEqual({
      table: "export_log",
      row: {
        user_id: "user-1",
        drawing_name: "Bracket.pdf",
        layout_key: "Bracket.pdf | B | 1.2",
        layout_revision: "1.2",
        layout_status: "Released",
        export_format: "PDF",
      },
    });
  });

  it("throws a message for the inspector when the insert fails", async () => {
    db.user = { id: "user-1", email: "a@example.com" };
    db.error = { message: "permission denied" };
    await expect(recordExport(event)).rejects.toThrow("could not be saved to the export log");
  });
});
