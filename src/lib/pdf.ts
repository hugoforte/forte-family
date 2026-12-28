// Draws a PDF, with pdf.js, onto a canvas of this page. A browser's own viewer
// will not do: Android's shows no PDF within a page, an iPhone's only the first
// page of one, and each keeps files its own way. pdf.js runs no script that is
// in a PDF, and a canvas has no link or form to follow.
//
// Only openFile (files.ts) loads this, when the first PDF opens.
import { ConvexError } from "convex/values";
import { getDocument, GlobalWorkerOptions, VerbosityLevel } from "pdfjs-dist/legacy/build/pdf.mjs";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import type { OpenedFile } from "./files";

GlobalWorkerOptions.workerSrc = workerUrl;

// What some PDFs need and do not hold: common fonts, tables of characters, and
// how to read scans. The app's own files, each fetched when one asks for it, so
// that a page looks the same on every device and nothing of it is missing.
const PARTS = import.meta.glob<string>(
  ["/node_modules/pdfjs-dist/standard_fonts/*.{pfb,ttf}", "/node_modules/pdfjs-dist/cmaps/*.bcmap", "/node_modules/pdfjs-dist/wasm/{jbig2,openjpeg,qcms_bg}.wasm"],
  { query: "?url&no-inline", import: "default", eager: true },
);
const partUrls = new Map(Object.entries(PARTS).map(([path, url]) => [path.slice(path.lastIndexOf("/") + 1), url]));

class Parts {
  async fetch({ filename }: { kind: string; filename: string }): Promise<Uint8Array> {
    const url = partUrls.get(filename);
    if (!url) throw new Error(`pdf.js asked for ${filename}, which the app does not have`);
    const response = await fetch(url);
    if (!response.ok) throw new Error(`Loading ${filename} failed: ${response.status}`);
    return new Uint8Array(await response.arrayBuffer());
  }
}

// Sharp at twice the width of a phone, and at most what an iPhone draws.
const PAGE_WIDTH = 2000;
const MAX_PIXELS = 8_000_000;
const MAX_HEIGHT = 8000;

// How large a page is drawn. A PDF can say that its page is of any size, such as
// a line with no height, and a canvas of no pixels cannot be drawn at all.
export function drawnSize(width: number, height: number): { scale: number; width: number; height: number } {
  const scale = Math.min(PAGE_WIDTH / width, MAX_HEIGHT / height, Math.sqrt(MAX_PIXELS / (width * height)));
  return { scale, width: Math.max(1, Math.floor(width * scale)), height: Math.max(1, Math.floor(height * scale)) };
}

const BROKEN = "This PDF is broken and could not be opened.";

export async function openPdf(bytes: ArrayBuffer): Promise<OpenedFile> {
  const task = getDocument({
    // A copy: pdf.js takes what it gets away to its Worker.
    data: new Uint8Array(bytes.slice(0)),
    BinaryDataFactory: Parts,
    useWorkerFetch: false,
    useSystemFonts: false,
    enableXfa: false,
    // Its warnings could put words of the file into the log.
    verbosity: VerbosityLevel.ERRORS,
  });
  let pdf: Awaited<typeof task.promise>;
  try {
    pdf = await task.promise;
  } catch (err) {
    void task.destroy();
    const { name } = err as Error;
    if (name === "PasswordException") throw new ConvexError("This PDF is locked with a password. Save it without one, or take a photo of the page.");
    if (name === "InvalidPDFException" || name === "FormatError") throw new ConvexError(BROKEN);
    throw err;
  }
  if (pdf.numPages === 0) {
    void task.destroy();
    throw new ConvexError(BROKEN);
  }
  return {
    pages: pdf.numPages,
    draw: async (number, canvas, signal) => {
      const page = await pdf.getPage(number);
      const natural = page.getViewport({ scale: 1 });
      const { scale, width, height } = drawnSize(natural.width, natural.height);
      const viewport = page.getViewport({ scale });
      if (signal.aborted) return "";
      canvas.width = width;
      canvas.height = height;
      const drawing = page.render({ canvas, viewport });
      const stop = () => drawing.cancel();
      signal.addEventListener("abort", stop);
      try {
        const [text] = await Promise.all([page.getTextContent(), drawing.promise]);
        return text.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : "") : "")).join("");
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
    close: () => void task.destroy(),
  };
}
