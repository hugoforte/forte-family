import { ConvexError } from "convex/values";
import { beforeEach, describe, expect, it, vi } from "vitest";

// jsdom does not draw: what pdf.js makes of a real file is in e2e/family.spec.ts.
const made = vi.hoisted(() => ({ pages: 1, destroy: vi.fn() }));
vi.mock("pdfjs-dist/legacy/build/pdf.mjs", () => ({
  GlobalWorkerOptions: {},
  VerbosityLevel: {},
  getDocument: () => ({ promise: Promise.resolve({ numPages: made.pages }), destroy: made.destroy }),
}));
const { drawnSize, openPdf } = await import("./pdf");

beforeEach(() => {
  made.pages = 1;
  made.destroy.mockReset();
});

describe("how large a page is drawn", () => {
  it("is sharp for a sheet of paper", () => {
    expect(drawnSize(612, 792)).toMatchObject({ width: 2000, height: 2588 });
  });

  it("is a size that a browser can draw, whatever the PDF says", () => {
    for (const [width, height] of [[14_400, 1], [14_400, 0.01], [1, 14_400], [0.01, 14_400], [14_400, 14_400], [1, 1]]) {
      const size = drawnSize(width, height);
      const said = `${width} by ${height}`;
      expect(size.width, said).toBeGreaterThanOrEqual(1);
      expect(size.height, said).toBeGreaterThanOrEqual(1);
      expect(Math.max(size.width, size.height), said).toBeLessThanOrEqual(8000);
      expect(size.width * size.height, said).toBeLessThanOrEqual(8_000_000);
    }
  });
});

describe("a PDF that opens", () => {
  it("is refused when it has no page to show", async () => {
    made.pages = 0;
    await expect(openPdf(new ArrayBuffer(8))).rejects.toThrow(new ConvexError("This PDF is broken and could not be opened."));
    expect(made.destroy).toHaveBeenCalledOnce();
  });
});
