import { describe, expect, it } from "vitest";
import { demoPdf } from "../seedFiles";
import { bareJpeg, documentKindName, keptFile, MAX_FILE, MAX_FROM, MAX_TITLE, parseDocument, sameDocument } from "./documentRules";

// All made up.
const NOW = Date.UTC(2026, 5, 1, 12, 0, 30);
const REPORT = { kind: "labReport", title: "Lipid panel", from: "Northside Lab", at: NOW };

function refusalOf(run: () => unknown): string {
  try {
    run();
  } catch (err) {
    return String((err as { data: unknown }).data);
  }
  throw new Error("expected a refusal");
}

describe("parseDocument", () => {
  const refusal = (raw: Record<string, unknown>) => refusalOf(() => parseDocument({ ...REPORT, ...raw }, NOW));

  it("takes a Lab Report or a Body Scan, and no other kind", () => {
    for (const kind of ["labReport", "bodyScan"]) expect(parseDocument({ ...REPORT, kind }, NOW).kind).toBe(kind);
    for (const kind of ["Lab Report", "toString", "", null, undefined, 3]) expect(refusal({ kind })).toBe("A report's kind is one of labReport, bodyScan");
  });

  it("asks for a title on one line, and takes where it is from or nothing", () => {
    expect(parseDocument({ ...REPORT, title: "  Lipid\n panel ", from: " Northside\tLab " }, NOW)).toMatchObject({ title: "Lipid panel", from: "Northside Lab" });
    for (const title of ["", " \n", null, 3]) expect(refusal({ title })).toBe("Give the report a title, such as what was tested");
    for (const from of ["", "  ", null, undefined]) expect(parseDocument({ ...REPORT, from }, NOW).from).toBeUndefined();
    expect(parseDocument({ ...REPORT, title: "a".repeat(MAX_TITLE), from: "a".repeat(MAX_FROM) }, NOW).title).toHaveLength(MAX_TITLE);
    expect(refusal({ title: "a".repeat(MAX_TITLE + 1) })).toBe("A report's title is at most 100 characters");
    expect(refusal({ from: "a".repeat(MAX_FROM + 1) })).toBe("Where a report is from is at most 100 characters");
  });

  it("takes a date from 2000 to a day from now", () => {
    expect(parseDocument(REPORT, NOW).at).toBe(Date.UTC(2026, 5, 1, 12, 0));
    for (const at of [Date.UTC(2000, 0, 1) - 1, NOW + 25 * 60 * 60_000, Number.NaN, "2026-06-01", null]) {
      expect(refusal({ at })).toBe("A report's date is from the year 2000 to today");
    }
  });

  it("is the same when nothing of it differs", () => {
    const report = parseDocument(REPORT, NOW);
    expect(sameDocument(report, { ...report })).toBe(true);
    for (const other of [{ kind: "bodyScan" }, { title: "Iron" }, { from: undefined }, { at: 0 }]) expect(sameDocument(report, { ...report, ...other })).toBe(false);
  });

  it("has a name for a kind that this code does not know", () => {
    expect(["labReport", "bodyScan", "toString", "xray"].map(documentKindName)).toEqual(["Lab Report", "Body Scan", "Report", "Report"]);
  });
});

// A JPEG by hand: segments, each a marker and what follows its length.
const segment = (marker: number, data: number[]) => [0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff, ...data];
const text = (s: string) => [...s].map((c) => c.charCodeAt(0));
const START = [0xff, 0xd8];
const END = [0xff, 0xd9];
const JFIF = segment(0xe0, [...text("JFIF\0"), 1, 1, 0, 0, 72, 0, 72, 0, 0]);
const COLORS = segment(0xe2, [...text("ICC_PROFILE\0"), 1, 1, 9, 9]);
const ADOBE = segment(0xee, [...text("Adobe"), 0, 100, 0, 0, 0, 0, 1]);
const TABLE = segment(0xdb, [0, 1, 2, 3]);
const size = (height: number, width: number, marker = 0xc0) => segment(marker, [8, height >> 8, height & 0xff, width >> 8, width & 0xff, 1, 1, 0x11, 0]);
// With a byte FF and a step within the picture.
const PICTURE = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 12, 0xff, 0, 34, 0xff, 0xd0, 56];
const PLACE = segment(0xe1, [...text("Exif\0\0GPS 52.519 N 2026:06:01")]);
const jpeg = (...parts: number[][]) => new Uint8Array(parts.flat());

describe("bareJpeg", () => {
  it("leaves a bare picture as it is", () => {
    const bare = jpeg(START, JFIF, COLORS, ADOBE, TABLE, size(20, 30), PICTURE, segment(0xc4, [1, 2]), PICTURE, END);
    expect(bareJpeg(bare)).toEqual(bare);
  });

  it("takes out the place, the time, words, small copies and whatever comes after the end", () => {
    const bare = jpeg(START, JFIF, TABLE, size(20, 30), PICTURE, END);
    const copy = segment(0xe0, [...text("JFIF\0"), 1, 1, 0, 0, 72, 0, 72, 1, 1, 7, 7, 7]);
    const second = segment(0xe2, [...text("MPF\0"), 1, 2, 3]);
    const full = jpeg(START, JFIF, PLACE, copy, second, segment(0xed, text("Photoshop 62.519")), segment(0xee, text("Adobe and more words")), TABLE, segment(0xfe, text("a comment")), size(20, 30), PICTURE, PLACE, END, text("<script>62.519</script>"));
    expect(bareJpeg(full)).toEqual(bare);
    // Fill bytes before a marker are no part of it.
    expect(bareJpeg(jpeg(START, [0xff, 0xff], TABLE, size(20, 30), PICTURE, END))).toEqual(jpeg(START, TABLE, size(20, 30), PICTURE, END));
  });

  it("refuses one that is cut short anywhere, or is no picture", () => {
    const whole = jpeg(START, JFIF, TABLE, size(20, 30), PICTURE, END);
    for (let length = 2; length < whole.length; length++) expect([length, refusalOf(() => bareJpeg(whole.subarray(0, length)))]).toEqual([length, "That picture is broken or cut short"]);
    for (const parts of [
      [START, END],
      [START, size(20, 30), END],
      [START, PICTURE, END],
      [START, size(0, 30), PICTURE, END],
      [START, size(20, 30), size(20, 30), PICTURE, END],
      [START, segment(0xc0, [8, 0]), PICTURE, END],
      [START, [0xff, 0x01], size(20, 30), PICTURE, END],
      [START, [0xff, 0xdb, 0, 1], size(20, 30), PICTURE, END],
      [START, segment(0xf0, [1]), size(20, 30), PICTURE, END],
    ]) {
      expect(refusalOf(() => bareJpeg(jpeg(...parts)))).toBe("That picture is broken or cut short");
    }
  });

  it("takes one of very many segments, and still finds the place among them", () => {
    const tables = new Array<number[]>(50_000).fill([0xff, 0xdb, 0, 2]);
    const bare = jpeg(START, size(20, 30), ...tables, ...tables, PICTURE, END);
    expect(bareJpeg(jpeg(START, size(20, 30), ...tables, PLACE, ...tables, PICTURE, END))).toEqual(bare);
  });

  it("refuses a small file that would open as a huge picture", () => {
    expect(refusalOf(() => bareJpeg(jpeg(START, size(65_000, 65_000, 0xc2), PICTURE, END)))).toBe("That picture has too many pixels");
    expect(bareJpeg(jpeg(START, size(5000, 5000), PICTURE, END))).toHaveLength(jpeg(START, size(5000, 5000), PICTURE, END).length);
  });
});

describe("keptFile", () => {
  const bufferOf = (bytes: Uint8Array | string) => (typeof bytes === "string" ? new TextEncoder().encode(bytes) : bytes).slice().buffer as ArrayBuffer;

  it("tells a PDF and a picture by what is in them, and keeps a PDF as it is", () => {
    const pdf = demoPdf([["Made up"]]);
    expect(keptFile(pdf)).toEqual({ contentType: "application/pdf", bytes: new Uint8Array(pdf) });
    const picture = keptFile(bufferOf(jpeg(START, PLACE, size(20, 30), PICTURE, END)));
    expect(picture).toEqual({ contentType: "image/jpeg", bytes: jpeg(START, size(20, 30), PICTURE, END) });
  });

  it("takes nothing else, whatever it is called", () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    for (const other of ["<!doctype html><script>1</script>", "<svg xmlns='http://www.w3.org/2000/svg'/>", " %PDF-1.4", "<html>%PDF-1.4", "PK\u0003\u0004", "GIF89a", "MZ", new Uint8Array(png), "\0\0\0\u0018ftypheic"]) {
      expect(refusalOf(() => keptFile(bufferOf(other)))).toBe("A report is a PDF or a picture");
    }
    for (const nothing of [undefined, null, "%PDF-1.4", {}, [], new ArrayBuffer(0), new Uint8Array([1])]) expect(refusalOf(() => keptFile(nothing))).toBe("Choose a file");
  });

  it("takes 5 MB and not a byte more", () => {
    const pdf = (length: number) => bufferOf("%PDF-1.4".padEnd(length, " "));
    expect(keptFile(pdf(MAX_FILE)).bytes).toHaveLength(MAX_FILE);
    expect(refusalOf(() => keptFile(pdf(MAX_FILE + 1)))).toBe("A file is at most 5 MB");
  });
});
