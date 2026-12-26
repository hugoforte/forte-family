// The files of Health on the device: what a Member picks is made ready to be
// kept, and a kept one is opened to be drawn. All of it stays in the memory of
// this page (ADR-0012): no address, cache or storage of the browser holds any.
import { ConvexError } from "convex/values";
import { keptFile, MAX_FILE, MB } from "../../convex/lib/documentRules";

export type FileBytes = { contentType: string; bytes: ArrayBuffer };

// A file that is open. `draw` draws one page, the first is 1, and gives its
// text, for a screen reader. A picture is one page, and has no text.
export type OpenedFile = {
  pages: number;
  draw: (page: number, canvas: HTMLCanvasElement, signal: AbortSignal) => Promise<string>;
  close: () => void;
};

export async function openFile({ contentType, bytes }: FileBytes): Promise<OpenedFile> {
  // Loaded when the first PDF opens: most of the app never needs it.
  if (contentType === "application/pdf") return await (await import("./pdf")).openPdf(bytes);
  if (contentType !== "image/jpeg") throw new ConvexError("This app does not know this kind of file. Close it and open it again.");
  const picture = await createImageBitmap(new Blob([bytes], { type: contentType }));
  return {
    pages: 1,
    draw: async (_page, canvas) => {
      canvas.width = picture.width;
      canvas.height = picture.height;
      canvas.getContext("2d")!.drawImage(picture, 0, 0);
      return "";
    },
    close: () => picture.close(),
  };
}

// About 220 dots to the inch for a page of paper, so the small print can be
// read, in about 1 MB.
const KEPT_PIXELS = 5_000_000;
const QUALITIES = [0.85, 0.6];

const startsWith = (head: Uint8Array, ...bytes: number[]) => bytes.every((byte, i) => head[i] === byte);
const isPdf = (head: Uint8Array) => startsWith(head, 0x25, 0x50, 0x44, 0x46, 0x2d);
const isPicture = (head: Uint8Array) => startsWith(head, 0xff, 0xd8) || startsWith(head, 0x89, 0x50, 0x4e, 0x47);
// What an iPhone takes: "ftyp" after the length, and then which kind.
const isHeic = (head: Uint8Array) => /^ftyp(hei|hev|mif1|msf1)/.test(String.fromCharCode(...head.slice(4, 12)));

const megabytes = (bytes: number) => (bytes / MB).toFixed(1);

async function ready(file: File): Promise<FileBytes> {
  let head: Uint8Array;
  try {
    head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  } catch {
    throw new ConvexError("This device could not read the file. Choose it again.");
  }
  if (isPdf(head)) {
    if (file.size > MAX_FILE) {
      throw new ConvexError(`This PDF has ${megabytes(file.size)} MB, and a file is at most ${MAX_FILE / MB} MB. Ask for a smaller one, or take a photo of each page that matters: the app makes photos smaller.`);
    }
    const kept = { contentType: "application/pdf", bytes: await file.arrayBuffer() };
    // One that cannot be opened now could not be opened later either.
    (await openFile(kept)).close();
    return kept;
  }
  if (!isPicture(head) && !isHeic(head)) throw new ConvexError("This is neither a PDF nor a photo. Choose a PDF, a JPEG or a PNG.");
  const drawn = await redrawn(file, isHeic(head));
  const { contentType, bytes } = keptFile(drawn);
  return { contentType, bytes: bytes.buffer };
}

// Every picture is drawn anew: that leaves out the place and the time it was
// taken, turns it upright, and makes it small enough to keep.
async function redrawn(file: File, heic: boolean): Promise<ArrayBuffer> {
  const url = URL.createObjectURL(file);
  try {
    const picture = new Image();
    picture.src = url;
    try {
      await picture.decode();
    } catch {
      throw new ConvexError(
        heic
          ? "This browser cannot open an iPhone's HEIC photo. Add it on the iPhone itself, or send it from there as a JPEG."
          : "This photo could not be opened. It may be broken or too large for this device.",
      );
    }
    const { naturalWidth: width, naturalHeight: height } = picture;
    const scale = Math.min(1, Math.sqrt(KEPT_PIXELS / (width * height)));
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.floor(width * scale));
    canvas.height = Math.max(1, Math.floor(height * scale));
    const paper = canvas.getContext("2d")!;
    // A JPEG has nothing to see through.
    paper.fillStyle = "white";
    paper.fillRect(0, 0, canvas.width, canvas.height);
    paper.imageSmoothingQuality = "high";
    paper.drawImage(picture, 0, 0, canvas.width, canvas.height);
    for (const quality of QUALITIES) {
      const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/jpeg", quality));
      if (blob && blob.size <= MAX_FILE) return await blob.arrayBuffer();
    }
    throw new ConvexError("This photo could not be made small enough. Take it again, or crop it to the page.");
  } finally {
    URL.revokeObjectURL(url);
  }
}

// Once for each file that was picked, also when the Member leaves the page and
// comes back to it.
const prepared = new WeakMap<File, Promise<FileBytes>>();
export function prepare(file: File): Promise<FileBytes> {
  let made = prepared.get(file);
  if (!made) {
    made = ready(file);
    prepared.set(file, made);
    // One that failed, say while there was no connection, is made anew.
    made.catch(() => prepared.delete(file));
  }
  return made;
}

// Puts a copy on the device, when the Member asks for one. Its name says
// nothing of what is in it: a list of downloads shows it.
export function saveCopy({ contentType, bytes }: FileBytes): void {
  const link = document.createElement("a");
  const url = URL.createObjectURL(new Blob([bytes], { type: contentType }));
  link.href = url;
  link.download = contentType === "application/pdf" ? "report.pdf" : "report.jpg";
  link.click();
  // Some browsers start the download only after a moment.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
