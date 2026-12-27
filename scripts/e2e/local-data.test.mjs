import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { familyIn, KEPT, NEVER_KEPT, secretsIn } from "./local-data.mjs";
import { zipOf } from "./local-test-zip.mjs";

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

it("tells one Family from another, by which a run sees that the kept data came in", () => {
  expect(familyIn(zipOf({ ...clean, "family/documents.jsonl": '{"_id":"f1","name":"The Example Family"}\n' }))).toBe("f1");
  expect(() => familyIn(zipOf(clean))).toThrow("no Family");
});
