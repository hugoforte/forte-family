import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { keepExport, KEPT, NEVER_KEPT, secretsIn } from "./local-data.mjs";
import { zipOf } from "./local-test-zip.mjs";

// A disk that takes half of a file and then has no more room.
const disk = vi.hoisted(() => ({ isFull: false }));
vi.mock("node:fs", async (original) => {
  const fs = /** @type {typeof import("node:fs")} */ (await original());
  /** @param {string} path @param {Buffer} bytes */
  const writeHalf = (path, bytes) => {
    fs.writeFileSync(path, bytes.subarray(0, bytes.length / 2));
    throw new Error("ENOSPC: no space left on device");
  };
  return { ...fs, writeFileSync: (/** @type {Parameters<typeof fs.writeFileSync>} */ ...given) => (disk.isFull ? writeHalf(/** @type {string} */ (given[0]), /** @type {Buffer} */ (given[1])) : fs.writeFileSync(...given)) };
});

const secrets = { "the staging key": "made&up/key?1", "the test password": 'made "up" password' };
const clean = {
  "README.md": "Welcome",
  "members/documents.jsonl": '{"_id":"m1","name":"Pat Example","email":"e2e-parent@example.org"}\n',
  "calendarReads/documents.jsonl": '{"_id":"r1","syncToken":"2026-12-27"}\n',
  "connections/documents.jsonl": "",
};
/** @param {Record<string, string | Buffer>} files */
const found = (files, method = 8) => secretsIn(zipOf({ ...clean, ...files }, method), secrets);
/** @param {string} what */
const inARow = (what) => ({ "activity/documents.jsonl": `{"_id":"a1"}\n${JSON.stringify({ _id: "a2", note: { deep: [`before ${what} after`] } })}\n` });

describe("secretsIn", () => {
  it("finds nothing in made-up data", () => {
    expect(found({})).toEqual([]);
    expect(found({}, 0)).toEqual([]);
  });

  it.each([
    ["as it is", secrets["the staging key"]],
    ["with JSON's marks", secrets["the test password"]],
    ["in an address", encodeURIComponent(secrets["the staging key"])],
    ["in base64", Buffer.from(secrets["the staging key"]).toString("base64")],
    ["in hex", Buffer.from(secrets["the staging key"]).toString("hex")],
  ])("finds a secret of this run %s, and does not show it", (_, written) => {
    const [first, ...more] = found(inARow(written));
    expect([first, more]).toEqual([expect.stringMatching(/^activity\/documents\.jsonl holds the (staging key|test password)$/), []]);
  });

  it("finds one in a stored file, and in a name in the zip itself", () => {
    expect(found({ "_storage/kg1.pdf": Buffer.concat([Buffer.from([0xff, 0xd8, 0]), Buffer.from(secrets["the staging key"])]) })).toEqual(["_storage/kg1.pdf holds the staging key"]);
    expect(found({ [`_storage/${secrets["the staging key"]}`]: "a file" })).toEqual(["the zip holds the staging key"]);
  });

  it.each([
    ["a token of a session (JWT)", `eyJ${"a".repeat(20)}.eyJ${"b".repeat(20)}.${"c".repeat(20)}`],
    ["a key of WorkOS", `sk_${"test"}_madeup`],
    ["a key of Convex", `prod:happy-animal-123|${"a1".repeat(20)}`],
    ["a token of GitHub", `ghs_${"a1".repeat(18)}`],
    ["a private key", "-----BEGIN PRIVATE KEY-----"],
  ])("finds %s, whoever's it is", (what, value) => {
    expect(found(inARow(value))).toEqual([`activity/documents.jsonl holds ${what}`]);
  });

  it.each(["sealed", "refreshToken", "auth", "apiKey", "privateKey", "client_secret"])("finds a field %s that holds something, and none that is empty", (name) => {
    expect(found({ "tasks/documents.jsonl": `{"_id":"t1","by":{"${name}":"x"}}\n` })).toEqual([`tasks/documents.jsonl has a field "${name}"`]);
    expect(found({ "tasks/documents.jsonl": `{"_id":"t1","${name}":""}\n` })).toEqual([]);
  });

  it.each([
    ["in a list", ["x"]],
    ["as bytes", { $bytes: "eA==" }],
    ["deeper", { now: { value: "x" } }],
  ])("finds what a field with such a name holds %s", (_, held) => {
    expect(found({ "tasks/documents.jsonl": `${JSON.stringify({ _id: "t1", refreshToken: held })}\n` })).toEqual(['tasks/documents.jsonl has a field "refreshToken"']);
  });

  it("lets a token through only where the pretend calendar keeps its place", () => {
    expect(found({ "tasks/documents.jsonl": '{"_id":"t1","syncToken":"2026-12-27"}\n' })).toEqual(['tasks/documents.jsonl has a field "syncToken"']);
  });

  // As WorkOS writes the token that keeps a test account signed in: only its look
  // tells, since the browser gets it and this run never sees it.
  it.each(["title", "summary", "key"])("finds a token that no name gives away, in %s", (name) => {
    const token = "yMade9Up1KqLmZ0rTbWn4sXvEh";
    const [first, ...more] = found({ "tasks/documents.jsonl": `${JSON.stringify({ _id: "t1", by: [{ [name]: `Buy ${token} now` }] })}\n` });
    expect([first, more]).toEqual([`tasks/documents.jsonl has something like a token in "${name}"`, []]);
  });

  // Where a Recipe is from (ADR-0017): the tests type links to example.com.
  it.each([
    ["https://example.com/", []],
    ["https://www.example.com/a-page-with-a-long-name/leek-pie?page=2&print=yes", []],
    ["https://www.example.com/pie?id=yMade9Up1KqLmZ0rTbWn4sXvEh", ['recipeSources/documents.jsonl has something like a token in "link"']],
    ["https://www.example.com/pie?page=2&access_token=made-up", ['recipeSources/documents.jsonl has a link with "access_token" in "link"']],
  ])("looks into the link of a Recipe: %s", (link, what) => {
    expect(found({ "recipeSources/documents.jsonl": `${JSON.stringify({ _id: "s1", recipeId: "r1", link })}\n`, "recipeReads/documents.jsonl": '{"_id":"n1","memberId":"m1","day":"2026-12-27","count":3}\n' })).toEqual(what);
  });

  it("looks into a stored file that is text as into a row, and takes nothing in a picture for text", () => {
    const token = "yMade9Up1KqLmZ0rTbWn4sXvEh";
    expect(found({ "_storage/kg1.pdf": "%PDF-1.4\n(Name: Pat Example, pat@example.org) Tj /WinAnsiEncoding\n" })).toEqual([]);
    expect(found({ "_storage/kg1.pdf": `(${token}) Tj` })).toEqual(["_storage/kg1.pdf has something like a token in its text"]);
    expect(found({ "_storage/kg1.pdf": "(from someone@not-made-up.test) Tj" })).toEqual(["_storage/kg1.pdf has an address that is not made up in its text"]);
    expect(found({ "_storage/kg1.jpg": Buffer.concat([Buffer.from([0xff, 0xd8, 0]), Buffer.from(token)]) })).toEqual([]);
  });

  it("does not take the ids of Convex and WorkOS and the sums of files for tokens", () => {
    const rows = {
      "members/documents.jsonl": '{"_id":"jd7f3k9q2m5x8w1c4v6b0n3h7g9t2r5y","workosUserId":"user_01MADEUP0123456789ABCDEFGH"}\n',
      "_storage/documents.jsonl": '{"_id":"kg2","sha256":"HQmYkzE9Zf1PXzkFI3Z1kLiEcP2a81Yj2RqAKWBSerY="}\n',
      "projectTemplateUses/documents.jsonl": '{"_id":"u1","key":"ae592016-b49b-476f-b543-0c29951db7e9"}\n',
    };
    expect(found(rows)).toEqual([]);
  });

  it("finds an address that is not made up", () => {
    expect(found({ "events/documents.jsonl": '{"_id":"e1","notes":"from someone@mail.example.com and pat@example.org"}\n' })).toEqual([]);
    expect(found({ "events/documents.jsonl": '{"_id":"e1","notes":"from someone@not-made-up.test"}\n' })).toEqual(['events/documents.jsonl has an address that is not made up in "notes"']);
  });

  it("keeps nothing of a table that nobody put on the list, or that holds the way into a service", () => {
    expect(found({ "newThings/documents.jsonl": '{"_id":"n1"}\n', "_components/more/things/documents.jsonl": '{"_id":"n1"}\n' })).toEqual([
      "newThings/documents.jsonl is of a table that may not be kept",
      "_components/more/things/documents.jsonl is of a table that may not be kept",
    ]);
    expect(found({ "newThings/documents.jsonl": "" })).toEqual([]);
    expect(found({ "pushSubscriptions/documents.jsonl": '{"_id":"p1"}\n' })).toEqual(["pushSubscriptions/documents.jsonl is of a table that may not be kept"]);
  });

  it("knows each table of the schema: a new one goes into KEPT, or into NEVER_KEPT when it holds a key or a token", () => {
    const schema = readFileSync(new URL("../../convex/schema.ts", import.meta.url), "utf8");
    const tables = [...schema.matchAll(/^ {2}(\w+): defineTable\(/gm)].map(([, name]) => name);
    expect([...KEPT, ...NEVER_KEPT].sort()).toEqual(tables.sort());
  });

  it("does not take what it cannot judge for clean", () => {
    expect(() => secretsIn(Buffer.from("not a zip"), secrets)).toThrow("not a ZIP file");
    expect(() => found({ "members/documents.jsonl": "" })).toThrow("no Members");
    expect(() => secretsIn(zipOf(clean), { "the staging key": "" })).toThrow("No value for the staging key");
  });
});

describe("keepExport", () => {
  /** @type {string} */
  let folder;
  beforeEach(() => void (folder = mkdtempSync(join(tmpdir(), "local-data-"))));
  afterEach(() => rmSync(folder, { recursive: true, force: true }));

  /** @param {string} family @param {string} [title] */
  const ofFamily = (family, title = "Sand the door") => zipOf({ ...clean, "family/documents.jsonl": `{"_id":"${family}"}\n`, "tasks/documents.jsonl": `${JSON.stringify({ _id: "t1", title })}\n` });
  /** What is kept after a run whose export is this one. @param {Buffer} exported @param {Buffer} [before] kept by the run before @param {boolean} [isDiskFull] */
  function keep(exported, before, isDiskFull = false) {
    const [from, to] = [join(folder, "export.zip"), join(folder, ".twin", "family.zip")];
    writeFileSync(from, exported);
    if (before) mkdirSync(dirname(to)), writeFileSync(to, before);
    let refusal = "";
    disk.isFull = isDiskFull;
    try {
      keepExport(from, to, secrets);
    } catch (error) {
      refusal = /** @type {Error} */ (error).message;
    } finally {
      disk.isFull = false;
    }
    return { refusal, kept: existsSync(to) ? readFileSync(to) : undefined };
  }

  it("keeps the export of a Family that starts, and then of the same one", () => {
    const [first, second] = [ofFamily("f1"), ofFamily("f1", "Paint the door")];
    expect(keep(first)).toEqual({ refusal: "", kept: first });
    rmSync(join(folder, ".twin"), { recursive: true });
    expect(keep(second, first)).toEqual({ refusal: "", kept: second });
  });

  it("leaves the kept file as it was when a secret is in the export, and says where", () => {
    const before = ofFamily("f1");
    expect(keep(ofFamily("f1", secrets["the staging key"]), before)).toEqual({ refusal: "The export may not be kept: tasks/documents.jsonl holds the staging key. The file of the last run is as it was.", kept: before });
  });

  it("leaves the kept file as it was when the disk is full halfway, and no half file beside it", () => {
    const before = ofFamily("f1");
    expect(keep(ofFamily("f1", "Paint the door"), before, true)).toEqual({ refusal: "ENOSPC: no space left on device", kept: before });
    expect(readdirSync(join(folder, ".twin"))).toEqual(["family.zip"]);
  });

  // Else the seed makes a new Family, every test passes on it, and no old data met the new code.
  it("sees that the kept data never came in", () => {
    const before = ofFamily("f1");
    expect(keep(ofFamily("f2"), before)).toEqual({ refusal: expect.stringMatching(/^The kept data did not come in/), kept: before });
    rmSync(join(folder, ".twin"), { recursive: true });
    expect(keep(zipOf(clean), before).refusal).toContain("no Family");
  });
});
