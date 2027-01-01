import { describe, expect, it } from "vitest";

import { checkPdfPage, pdfPageName } from "@/lib/pivot/drawing-file";

describe("checkPdfPage", () => {
  it("accepts every page from 1 to the page count", () => {
    expect(checkPdfPage(1, 3)).toBe(1);
    expect(checkPdfPage(3, 3)).toBe(3);
  });

  it("rejects a page that does not exist, with the page count in the message", () => {
    expect(() => checkPdfPage(4, 3)).toThrow("This PDF has 3 pages; page 4 does not exist.");
    expect(() => checkPdfPage(0, 3)).toThrow("page 0 does not exist");
  });

  it("rejects a page that is not a whole number", () => {
    expect(() => checkPdfPage(1.5, 3)).toThrow("does not exist");
    expect(() => checkPdfPage(Number.NaN, 3)).toThrow("does not exist");
  });

  it("uses the singular for a single-page PDF", () => {
    expect(() => checkPdfPage(2, 1)).toThrow("This PDF has 1 page; page 2 does not exist.");
  });
});

describe("pdfPageName", () => {
  it("keeps the file name for a single-page PDF", () => {
    expect(pdfPageName("bracket.pdf", 1, 1)).toBe("bracket.pdf");
  });

  it("gives each page of a multi-page PDF its own name, so saved layouts do not collide", () => {
    expect(pdfPageName("bracket.pdf", 1, 3)).toBe("bracket.pdf (page 1)");
    expect(pdfPageName("bracket.pdf", 2, 3)).not.toBe(pdfPageName("bracket.pdf", 1, 3));
  });
});
