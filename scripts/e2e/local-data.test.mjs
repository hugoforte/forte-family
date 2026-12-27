import { describe, expect, it } from "vitest";
import { secretsIn } from "./local-data.mjs";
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
    expect(found({ "connections/documents.jsonl": `{"_id":"c1","by":{"${name}":"x"}}\n` })).toEqual([`connections/documents.jsonl has a field "${name}"`]);
    expect(found({ "connections/documents.jsonl": `{"_id":"c1","${name}":""}\n` })).toEqual([]);
  });

  it("does not take what it cannot judge for clean", () => {
    expect(() => secretsIn(Buffer.from("not a zip"), secrets)).toThrow("not a ZIP file");
    expect(() => found({ "members/documents.jsonl": "" })).toThrow("no Members");
    expect(() => secretsIn(zipOf(clean), { "the staging key": "" })).toThrow("No value for the staging key");
  });
});
