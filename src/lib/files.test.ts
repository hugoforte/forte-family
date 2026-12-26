import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConvexError } from "convex/values";
import { MAX_FILE } from "../../convex/lib/documentRules";
import { openFile, prepare, saveCopy } from "./files";

// jsdom neither draws nor decodes: what a browser does with a real file is in
// e2e/family.spec.ts.
const openPdf = vi.hoisted(() => vi.fn());
vi.mock("./pdf", () => ({ openPdf }));

const PDF = "%PDF-1.7\nmade up";
const JPEG = [0xff, 0xd8, 0xff];
const PNG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const HEIC = [0, 0, 0, 24, ...new TextEncoder().encode("ftypheic")];
const fileOf = (content: string | number[], name = "report.pdf", type = "application/pdf") => new File([typeof content === "string" ? content : new Uint8Array(content)], name, { type });
// A JPEG as a canvas makes one: 40 by 30, and nothing in it.
const drawnJpeg = (length = 0) =>
  new Uint8Array([0xff, 0xd8, 0xff, 0xc0, 0, 11, 8, 0, 30, 0, 40, 1, 1, 0x11, 0, 0xff, 0xda, 0, 8, 1, 1, 0, 0, 0x3f, 0, ...new Array<number>(length).fill(1), 0xff, 0xd9]);
const refusal = (file: File) => prepare(file).then(() => "kept", (err: unknown) => (err instanceof ConvexError ? (err.data as string) : `not a sentence for a Member: ${String(err)}`));

let size = { width: 4000, height: 3000 };
let decodes = true;
let blobs: (Blob | null)[] = [];
let canvases: { width: number; height: number; quality: unknown[] }[] = [];
const pen = { fillRect: vi.fn(), drawImage: vi.fn() };
const close = vi.fn();
beforeEach(() => {
  size = { width: 4000, height: 3000 };
  decodes = true;
  blobs = [new Blob([drawnJpeg()])];
  canvases = [];
  openPdf.mockReset().mockResolvedValue({ pages: 1, draw: vi.fn(), close });
  vi.stubGlobal(
    "Image",
    class {
      src = "";
      naturalWidth = size.width;
      naturalHeight = size.height;
      decode = async () => {
        if (!decodes) throw new DOMException("no", "EncodingError");
      };
    },
  );
  URL.createObjectURL = vi.fn(() => "blob:made-up");
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(pen as never);
  vi.spyOn(HTMLCanvasElement.prototype, "toBlob").mockImplementation(function (this: HTMLCanvasElement, done, type, quality) {
    expect(type).toBe("image/jpeg");
    canvases.push({ width: this.width, height: this.height, quality: [quality] });
    done(blobs.shift() ?? null);
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  pen.fillRect.mockReset();
  pen.drawImage.mockReset();
  close.mockReset();
});

describe("a file that a Member picks", () => {
  it("is a PDF by its content, and is kept as it is", async () => {
    const { contentType, bytes } = await prepare(fileOf(PDF, "holiday.jpg", "image/jpeg"));
    expect(contentType).toBe("application/pdf");
    expect(new TextDecoder().decode(bytes)).toBe(PDF);
    // Opened once, to see that it can be, and let go.
    expect(openPdf).toHaveBeenCalledOnce();
    expect(close).toHaveBeenCalledOnce();
  });

  it.each([
    ["a page of HTML with the name of a PDF", fileOf("<html><script>1</script></html>")],
    ["a drawing that can hold a script", fileOf("<svg xmlns='http://www.w3.org/2000/svg'/>", "a.jpg", "image/jpeg")],
    ["an empty one", fileOf("")],
    ["a GIF", fileOf("GIF89a", "a.png", "image/png")],
  ])("is refused when it is %s", async (_what, file) => {
    expect(await refusal(file)).toBe("This is neither a PDF nor a photo. Choose a PDF, a JPEG or a PNG.");
  });

  it("is refused with what to do when a PDF is too large, without reading it", async () => {
    const file = fileOf(PDF);
    Object.defineProperty(file, "size", { value: MAX_FILE + 1_300_000 });
    expect(await refusal(file)).toMatch(/^This PDF has 6\.3 MB, and a file is at most 5 MB\. Ask for a smaller one, or take a photo/);
    expect(openPdf).not.toHaveBeenCalled();
  });

  it("is refused when it cannot be opened, before it is kept", async () => {
    openPdf.mockRejectedValue(new ConvexError("This PDF is locked with a password."));
    expect(await refusal(fileOf(PDF))).toBe("This PDF is locked with a password.");
  });

  it("is refused when the device cannot read it any more", async () => {
    const file = fileOf(PDF);
    file.slice = () => ({ arrayBuffer: () => Promise.reject(new DOMException("gone", "NotReadableError")) }) as unknown as Blob;
    expect(await refusal(file)).toBe("This device could not read the file. Choose it again.");
  });

  it.each([
    ["a JPEG", JPEG],
    ["a PNG", PNG],
    ["an iPhone's photo, where the browser can open it", HEIC],
  ])("is drawn anew when it is %s, so that nothing the camera wrote stays", async (_what, head) => {
    const { contentType, bytes } = await prepare(fileOf([...head, ...new TextEncoder().encode("41.8781 N QQ7")], "IMG_1.jpg", "image/jpeg"));
    expect(contentType).toBe("image/jpeg");
    expect(new TextDecoder("latin1").decode(bytes)).not.toMatch(/QQ7/);
    expect(new Uint8Array(bytes)).toEqual(drawnJpeg());
    // White under a picture to see through.
    expect(pen.fillRect.mock.invocationCallOrder[0]).toBeLessThan(pen.drawImage.mock.invocationCallOrder[0]);
    expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:made-up");
  });

  it("is made smaller when it is a large photo, and never larger", async () => {
    await prepare(fileOf(JPEG));
    expect(canvases).toEqual([{ width: 2581, height: 1936, quality: [0.85] }]);
    expect(2581 * 1936).toBeLessThanOrEqual(5_000_000);
    size = { width: 400, height: 300 };
    blobs = [new Blob([drawnJpeg()])];
    await prepare(fileOf(JPEG));
    expect(canvases[1]).toMatchObject({ width: 400, height: 300 });
  });

  it("is made smaller still when that is not enough, and else refused with what to do", async () => {
    const large = { size: MAX_FILE + 1 } as Blob;
    blobs = [large, new Blob([drawnJpeg()])];
    await prepare(fileOf(JPEG));
    expect(canvases.map(({ quality }) => quality[0])).toEqual([0.85, 0.6]);
    blobs = [large, null];
    expect(await refusal(fileOf(JPEG))).toBe("This photo could not be made small enough. Take it again, or crop it to the page.");
  });

  it("gets a clear sentence when the browser cannot open the photo", async () => {
    decodes = false;
    expect(await refusal(fileOf(HEIC, "IMG_1.heic", "image/heic"))).toBe("This browser cannot open an iPhone's HEIC photo. Add it on the iPhone itself, or send it from there as a JPEG.");
    expect(await refusal(fileOf(JPEG))).toBe("This photo could not be opened. It may be broken or too large for this device.");
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(2);
  });

  it("is made ready once, however often a page shows it", async () => {
    const file = fileOf(JPEG);
    const [a, b] = await Promise.all([prepare(file), prepare(file)]);
    expect(a).toBe(b);
    expect(canvases).toHaveLength(1);
  });

  it("is made ready anew after it failed, say without a connection", async () => {
    const file = fileOf(PDF);
    openPdf.mockRejectedValueOnce(new TypeError("Failed to fetch dynamically imported module"));
    await expect(prepare(file)).rejects.toThrow("Failed to fetch");
    await expect(prepare(file)).resolves.toMatchObject({ contentType: "application/pdf" });
  });
});

it("opens no kind of file that it does not know", async () => {
  await expect(openFile({ contentType: "text/html", bytes: new ArrayBuffer(3) })).rejects.toThrow("does not know this kind of file");
});

it.each([
  ["application/pdf", "report.pdf"],
  ["image/jpeg", "report.jpg"],
])("puts a copy of %s on the device under a name that says nothing", (contentType, name) => {
  vi.useFakeTimers();
  let link: HTMLAnchorElement | undefined;
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (this: HTMLAnchorElement) {
    link = this;
  });
  saveCopy({ contentType, bytes: new ArrayBuffer(3) });
  expect(link).toMatchObject({ download: name, href: "blob:made-up" });
  expect(document.contains(link!)).toBe(false);
  vi.runAllTimers();
  expect(URL.revokeObjectURL).toHaveBeenCalledWith("blob:made-up");
  vi.useRealTimers();
});
