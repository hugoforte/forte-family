import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BACKEND, envForCli, getBackend, hidden, onlyFileOf, targetFor, withoutKeys } from "./local-backend.mjs";

/** A zip as GitHub's release has it. @param {Record<string, string>} files */
function zipOf(files, method = 8) {
  const parts = [];
  const list = [];
  let at = 0;
  for (const [name, text] of Object.entries(files)) {
    const bytes = method === 8 ? deflateRawSync(text) : Buffer.from(text);
    const both = Buffer.alloc(26);
    both.writeUInt16LE(20, 0);
    both.writeUInt16LE(method, 4);
    both.writeUInt32LE(crc32(text), 10);
    both.writeUInt32LE(bytes.length, 14);
    both.writeUInt32LE(text.length, 18);
    both.writeUInt16LE(name.length, 22);
    const place = Buffer.alloc(14);
    place.writeUInt32LE(at, 10);
    const local = Buffer.concat([Buffer.from("PK\x03\x04", "latin1"), both, Buffer.from(name), bytes]);
    list.push(Buffer.from("PK\x01\x02\x14\x00", "latin1"), both, place, Buffer.from(name));
    parts.push(local);
    at += local.length;
  }
  const count = Object.keys(files).length;
  const end = Buffer.alloc(22);
  end.write("PK\x05\x06", "latin1");
  end.writeUInt16LE(count, 8);
  end.writeUInt16LE(count, 10);
  end.writeUInt32LE(Buffer.concat(list).length, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...list, end]);
}

describe("onlyFileOf", () => {
  it.each([0, 8])("gives the file as it was, packed in way %i", (method) => {
    expect(onlyFileOf(zipOf({ backend: "a program ".repeat(50) }, method)).toString()).toBe("a program ".repeat(50));
  });

  it("refuses what is no zip with one file", () => {
    expect(() => onlyFileOf(zipOf({ a: "1", b: "2" }))).toThrow("Not a zip with one file");
    expect(() => onlyFileOf(Buffer.from("<html>Not found</html>"))).toThrow("Not a zip with one file");
  });
});

describe("targetFor", () => {
  it("names a file with a chosen hash for each machine that the tests run on", () => {
    expect([targetFor("linux", "x64"), targetFor("win32", "x64"), targetFor("darwin", "arm64")]).toEqual(["x86_64-unknown-linux-gnu", "x86_64-pc-windows-msvc", "aarch64-apple-darwin"]);
    expect(Object.values(BACKEND.sha256).filter((hash) => !/^[0-9a-f]{64}$/.test(hash))).toEqual([]);
  });

  it("says when Convex has none", () => {
    expect(() => targetFor("win32", "arm64")).toThrow("Convex has no backend for win32 on arm64.");
    expect(() => targetFor("freebsd", "x64")).toThrow("Convex has no backend");
  });
});

describe("getBackend", () => {
  const target = "x86_64-unknown-linux-gnu";
  const chosen = BACKEND.sha256[target];
  const zip = zipOf({ "convex-local-backend": "the program" });
  /** @type {string} */
  let folder;
  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), "local-backend-"));
    BACKEND.sha256[target] = createHash("sha256").update(zip).digest("hex");
  });
  afterEach(() => {
    BACKEND.sha256[target] = chosen;
    rmSync(folder, { recursive: true, force: true });
  });

  it("brings the chosen release once, and has it from then on", async () => {
    const get = vi.fn(async () => new Response(zip));
    const program = await getBackend(folder, { target, get });
    expect(readFileSync(program, "utf8")).toBe("the program");
    expect(get.mock.calls).toEqual([[`https://github.com/convex/convex-backend/releases/download/${BACKEND.version}/convex-local-backend-${target}.zip`]]);
    expect(await getBackend(folder, { target, get })).toBe(program);
    expect(get).toHaveBeenCalledTimes(1);
    expect(readdirSync(folder)).toHaveLength(1);
  });

  it("keeps nothing of a file that is not the chosen one, and says what to do", async () => {
    const other = zipOf({ "convex-local-backend": "another program" });
    await expect(getBackend(folder, { target, get: async () => new Response(other) })).rejects.toThrow(/is not the file that was chosen.*It was not run.*ci-and-deploy\.md/);
    expect(readdirSync(folder)).toEqual([]);
  });

  it("says at once when the release is gone", async () => {
    const get = vi.fn(async () => new Response("Not Found", { status: 404 }));
    await expect(getBackend(folder, { target, get, pauseMs: 1 })).rejects.toThrow(/answered 404\. When Convex has taken this release away, choose another one/);
    expect(get).toHaveBeenCalledTimes(1);
  });

  it("asks again after a broken connection and an error of GitHub's", async () => {
    const get = vi
      .fn()
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce(new Response("", { status: 502 }))
      .mockResolvedValueOnce(new Response(zip));
    expect(readFileSync(await getBackend(folder, { target, get, pauseMs: 1 }), "utf8")).toBe("the program");
    await expect(getBackend(join(folder, "other"), { target, get: async () => Promise.reject(new Error("no line")), pauseMs: 1 })).rejects.toThrow("did not come: no line");
  });
});

describe("envForCli", () => {
  const backend = { url: "http://127.0.0.1:3210", adminKey: "admin" };

  it("knows the backend on this machine and no other, also not from .env.local", () => {
    const env = envForCli({ PATH: "/bin", CONVEX_DEPLOYMENT: "dev:happy-animal-123", WORKOS_API_KEY: "sk", E2E_PASSWORD: "pw" }, backend);
    expect(env).toEqual({ PATH: "/bin", CONVEX_DEPLOYMENT: "", CONVEX_DEPLOY_KEY: "", CONVEX_DEPLOYMENT_TOKEN: "", CONVEX_SELF_HOSTED_URL: backend.url, CONVEX_SELF_HOSTED_ADMIN_KEY: "admin" });
  });

  it.each(["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT_TOKEN"])("does not go on with %s, and does not show it", (name) => {
    expect(() => envForCli({ [name]: "prod:made-up|key" }, backend)).toThrow(new RegExp(`^${name} is set, [^|]*$`));
  });

  it("refuses a backend that is somewhere else", () => {
    for (const url of ["https://happy-animal-123.convex.cloud", "http://127.0.0.1.example.org:3210"]) expect(() => envForCli({}, { ...backend, url })).toThrow("is not on this machine");
  });
});

it("programs that the tests start get none of the tests' keys", () => {
  expect(withoutKeys({ PATH: "/bin", WORKOS_API_KEY: "a", E2E_PASSWORD: "b", VERCEL_AUTOMATION_BYPASS_SECRET: "c", GITHUB_TOKEN: "d" })).toEqual({ PATH: "/bin" });
});

it("a text loses each value that is hidden, and an empty one hides nothing", () => {
  expect(hidden("key abc, again abc, and def", ["abc", "", "def"])).toBe("key [hidden], again [hidden], and [hidden]");
});
