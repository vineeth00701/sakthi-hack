// AS9102 Form 3 Excel and PDF inspection layout, ported from export_engine.py.
// Both files are built in the browser.
import type { Characteristic } from "./types";

export interface ExportInput {
  drawingName: string;
  drawingRevision: string;
  layoutRevision: string;
  characteristics: Characteristic[];
  /** Set only for a released layout. */
  approver: string | null;
  /** Ballooned drawing as a JPEG data URL (PDF only). */
  balloonedImage?: { dataUrl: string; width: number; height: number };
}

const pad = (n: number) => String(n).padStart(2, "0");
function stamp(withSeconds: boolean) {
  const d = new Date();
  const date = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  return `${date} ${pad(d.getHours())}:${pad(d.getMinutes())}${withSeconds ? `:${pad(d.getSeconds())}` : ""}`;
}

/** Empty values print as a dash; text can never run as a spreadsheet formula. */
function cell(value: unknown, blank: string | null = "-"): string | number | null {
  if (value === null || value === undefined || value === "") return blank;
  if (typeof value === "number") return value;
  const text = String(value);
  return text.startsWith("=") ? `'${text}` : text;
}

/** The PDF core fonts are Latin-1, so drawing symbols are written as words. */
function pdfText(value: unknown, limit?: number): string {
  let text = String(cell(value));
  const words: Record<string, string> = { "↧": " DEEP ", "⌴": "CBORE ", "□": "SQ ", "⌢": "ARC ", "–": "-", "—": "-" };
  for (const [a, b] of Object.entries(words)) text = text.replaceAll(a, b);
  text = text.split(/\s+/).filter(Boolean).join(" ").replace(/[^\x20-\xFF]/g, "?");
  return limit === undefined || text.length <= limit ? text : text.slice(0, limit - 2) + "..";
}

export async function buildExcel(input: ExportInput): Promise<Blob> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const startRow = 7;
  const ws = wb.addWorksheet("AS9102 Form 3 Inspection", {
    views: [{ state: "frozen", ySplit: startRow }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, printTitlesRow: `${startRow}:${startRow}` },
  });
  const navy = "FF1E3A8A";
  const subFont = { name: "Segoe UI", size: 10, bold: true, color: { argb: "FF475569" } };
  const dataFont = { name: "Segoe UI", size: 10 };
  const thin = { style: "thin" as const, color: { argb: "FFCBD5E1" } };

  ws.mergeCells("A1:K1");
  const title = ws.getCell("A1");
  title.value = "AS9102 FORM 3: CHARACTERISTIC ACCOUNTABILITY & INSPECTION LAYOUT";
  title.font = { name: "Segoe UI", size: 14, bold: true, color: { argb: navy } };
  title.alignment = { horizontal: "center", vertical: "middle" };
  ws.getRow(1).height = 28;

  const approver = input.approver;
  const metadata: [string, string, string, string][] = [
    ["Part / Drawing Name:", input.drawingName, "Drawing Revision:", input.drawingRevision],
    ["Inspection Layout Rev:", input.layoutRevision, "Date Prepared:", stamp(true)],
    ["Quality Inspector:", approver || "Not approved yet", "Status:", approver ? "VERIFIED & APPROVED" : "DRAFT / IN-REVIEW"],
  ];
  metadata.forEach((row, i) => {
    const r = i + 3;
    ws.mergeCells(`A${r}:B${r}`);
    ws.mergeCells(`C${r}:D${r}`);
    ws.getCell(`A${r}`).value = row[0];
    ws.getCell(`A${r}`).font = subFont;
    ws.getCell(`C${r}`).value = cell(row[1]);
    ws.getCell(`C${r}`).font = dataFont;
    ws.getCell(`E${r}`).value = row[2];
    ws.getCell(`E${r}`).font = subFont;
    ws.getCell(`F${r}`).value = cell(row[3]);
    ws.getCell(`F${r}`).font = dataFont;
  });

  const headers: [string, number][] = [
    ["Char #", 8], ["View", 14], ["Zone", 8], ["Type", 21], ["Design Specification", 22], ["Nominal", 12],
    ["Lower Limit", 13], ["Upper Limit", 13], ["Inspection Tool / Method", 52], ["Actual (Measured)", 19], ["Result", 12],
  ];
  headers.forEach(([name, width], i) => {
    const c = ws.getCell(startRow, i + 1);
    c.value = name;
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: navy } };
    c.font = { name: "Segoe UI", size: 11, bold: true, color: { argb: "FFFFFFFF" } };
    c.alignment = { horizontal: "center", vertical: "middle" };
    ws.getColumn(i + 1).width = width;
  });
  ws.getRow(startRow).height = 24;

  input.characteristics.forEach((ch, i) => {
    const r = startRow + 1 + i;
    const values = [
      ch.balloon_no ?? i + 1, cell(ch.view), cell(ch.zone), cell(ch.type), cell(ch.specification), cell(ch.nominal),
      cell(ch.lower_limit), cell(ch.upper_limit), cell(ch.suggested_tool), cell(ch.actual_measurement, null), ch.pass_fail || "Pending",
    ];
    values.forEach((v, col) => {
      const c = ws.getCell(r, col + 1);
      c.value = v;
      c.font = dataFont;
      c.border = { top: thin, left: thin, right: thin, bottom: thin };
      if ([0, 1, 2, 10].includes(col)) c.alignment = { horizontal: "center", vertical: "middle" };
      else if ([5, 6, 7].includes(col)) c.alignment = { horizontal: "right", vertical: "middle" };
    });
    const colour = ch.pass_fail === "Pass" ? "FFDCFCE7" : ch.pass_fail === "Fail" ? "FFFEE2E2" : null;
    if (colour) ws.getCell(r, 11).fill = { type: "pattern", pattern: "solid", fgColor: { argb: colour } };
  });

  const buffer = await wb.xlsx.writeBuffer();
  return new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}

export async function buildPdf(input: ExportInput): Promise<Blob> {
  const { jsPDF } = await import("jspdf");
  const pdf = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageW = 297;
  const left = 15;

  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(16);
  pdf.setTextColor(30, 58, 138);
  pdf.text("PS-012: AUTOMATED INSPECTION LAYOUT REPORT", pageW / 2, 17, { align: "center" });
  pdf.setFont("helvetica", "normal");
  pdf.setFontSize(10);
  pdf.setTextColor(100, 116, 139);
  pdf.text(
    `Drawing: ${pdfText(input.drawingName, 60)}  |  Drawing Rev: ${pdfText(input.drawingRevision, 12)}  |  Layout Rev: ${pdfText(input.layoutRevision, 12)}  |  Date: ${stamp(false)}`,
    pageW / 2,
    24,
    { align: "center" },
  );

  const img = input.balloonedImage;
  if (img) {
    // Largest size that fits the page without distorting the drawing
    const top = 30;
    const maxW = 267;
    const maxH = 195 - top;
    const k = Math.min(maxW / img.width, maxH / img.height);
    pdf.addImage(img.dataUrl, "JPEG", left + (maxW - img.width * k) / 2, top, img.width * k, img.height * k);
  }

  pdf.addPage();
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(13);
  pdf.setTextColor(30, 58, 138);
  pdf.text("AS9102 / PPAP Form 3: Characteristic Accountability List", left, 16);

  const widths = [12, 20, 13, 34, 46, 18, 20, 20, 64, 20];
  const names = ["No.", "View", "Zone", "Type", "Specification", "Nominal", "Lower", "Upper", "Suggested Method", "Result"];
  const aligns = ["C", "C", "C", "L", "L", "R", "R", "R", "L", "C"];
  const limits: (number | undefined)[] = [undefined, 11, undefined, 20, 28, 10, 11, 11, 40, 10];
  let y = 21;

  const row = (texts: string[], h: number, header: boolean) => {
    let x = left;
    texts.forEach((text, i) => {
      const w = widths[i] ?? 20;
      if (header) {
        pdf.setFillColor(30, 58, 138);
        pdf.rect(x, y, w, h, "F");
      }
      pdf.setDrawColor(header ? 30 : 120, header ? 58 : 120, header ? 138 : 120);
      pdf.rect(x, y, w, h, "S");
      const align = header ? "C" : aligns[i];
      const tx = align === "C" ? x + w / 2 : align === "R" ? x + w - 1.2 : x + 1.2;
      pdf.text(text, tx, y + h / 2, { align: align === "C" ? "center" : align === "R" ? "right" : "left", baseline: "middle" });
      x += w;
    });
    y += h;
  };
  const tableHeader = () => {
    pdf.setFont("helvetica", "bold");
    pdf.setFontSize(8);
    pdf.setTextColor(255, 255, 255);
    row(names, 7, true);
    pdf.setFont("helvetica", "normal");
    pdf.setTextColor(30, 41, 59);
  };

  tableHeader();
  for (const ch of input.characteristics) {
    if (y > 188) {
      pdf.addPage();
      y = 15;
      tableHeader();
    }
    const values = [ch.balloon_no, ch.view, ch.zone, ch.type, ch.specification, ch.nominal, ch.lower_limit, ch.upper_limit, ch.suggested_tool, ch.pass_fail];
    row(values.map((v, i) => pdfText(v, limits[i])), 6, false);
  }

  if (y > 178) {
    pdf.addPage();
    y = 15;
  }
  y += 9;
  const approver = input.approver;
  pdf.setFont("helvetica", "bold");
  pdf.setFontSize(9);
  pdf.setTextColor(15, 23, 42);
  pdf.text("Status: " + (approver ? "VERIFIED & RELEASED" : "DRAFT - NOT APPROVED FOR USE"), left, y);
  pdf.text(`Inspector Approval: ${approver ? pdfText(approver, 40) : "____________________"}`, left, y + 6);
  pdf.text(`Sign-off Date: ${approver ? stamp(false).slice(0, 10) : "____________________"}`, left + 120, y + 6);

  return pdf.output("blob");
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
