// @ts-check
// Convex's own backend as a program on this machine, for one run of the browser
// tests (local.mjs): it uses nothing of the Convex team's quota, needs no key to
// Convex, and is gone after the run.
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { inflateRawSync } from "node:zlib";

/**
 * The one release that runs, and the SHA-256 of its file for each kind of
 * machine. Convex makes a release almost every day; none of them runs here
 * until someone changes this ("The backend in the job" in
 * docs/guides/ci-and-deploy.md).
 */
export const BACKEND = {
  version: "precompiled-2026-12-21-26984c6",
  /** @type {Record<string, string>} */
  sha256: {
    "aarch64-apple-darwin": "8cd3d17bde397cea7fdd1e44e9ddba552c361b54491cdbd87f546044a6009f0a",
    "aarch64-unknown-linux-gnu": "bb228c5c4645cc82b5ef0a59edb7ff3fd3649f23c8cbf0d18a27093f2bbd6b24",
    "x86_64-apple-darwin": "4935aa60628ed4dbb14456b1921f56589eb70adfe1e8c332c92ad74e27c52caf",
    "x86_64-pc-windows-msvc": "55c839ec489c659d23d3daec8805803600783503729241d098fe9030da6e974c",
    "x86_64-unknown-linux-gnu": "8020335d94d53b349d02deacf1e1e40e8789609f8daf8454822f5e5cfd61773e",
  },
};
const RELEASES = "https://github.com/convex/convex-backend/releases/download";
const HOW = 'See "The backend in the job" in docs/guides/ci-and-deploy.md.';

/** Convex's name for a kind of machine. @param {string} platform @param {string} arch */
export function targetFor(platform, arch) {
  const cpu = { x64: "x86_64", arm64: "aarch64" }[arch];
  const system = { linux: "unknown-linux-gnu", darwin: "apple-darwin", win32: "pc-windows-msvc" }[platform];
  const target = `${cpu}-${system}`;
  if (!(target in BACKEND.sha256)) throw new Error(`Convex has no backend for ${platform} on ${arch}.`);
  return target;
}

/** The one file of a zip that holds only one. @param {Buffer} zip */
export function onlyFileOf(zip) {
  const end = zip.lastIndexOf("PK\x05\x06");
  if (end < 0 || zip.readUInt16LE(end + 10) !== 1) throw new Error("Not a zip with one file");
  const entry = zip.readUInt32LE(end + 16);
  const method = zip.readUInt16LE(entry + 10);
  const local = zip.readUInt32LE(entry + 42);
  const from = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
  const bytes = zip.subarray(from, from + zip.readUInt32LE(entry + 20));
  if (method !== 0 && method !== 8) throw new Error(`A zip made in a way that this does not read (${method})`);
  return method === 8 ? inflateRawSync(bytes) : bytes;
}

/**
 * The file, once GitHub gives it: a connection that breaks and an error of
 * GitHub's own get two more tries.
 * @param {string} url @param {typeof fetch} get @param {number} pauseMs
 */
async function download(url, get, pauseMs) {
  for (let tries = 1; ; tries++) {
    try {
      const res = await get(url);
      if (res.ok) return Buffer.from(await res.arrayBuffer());
      if (res.status < 500 || tries === 3) return res.status;
    } catch (error) {
      if (tries === 3) throw new Error(`${url} did not come: ${/** @type {Error} */ (error).message}`);
    }
    await wait(pauseMs);
  }
}

/**
 * Where the program is. Brings it here first when it is not, and never runs or
 * keeps a file that is not the one named above.
 * @param {string} folder
 * @param {{ target?: string, get?: typeof fetch, pauseMs?: number }} [options]
 */
export async function getBackend(folder, { target = targetFor(process.platform, process.arch), get = fetch, pauseMs = 3_000 } = {}) {
  const { version, sha256 } = BACKEND;
  const program = join(folder, `${version}-${target}${target.includes("windows") ? ".exe" : ""}`);
  if (existsSync(program)) return program;
  const url = `${RELEASES}/${version}/convex-local-backend-${target}.zip`;
  const zip = await download(url, get, pauseMs);
  if (typeof zip === "number") throw new Error(`${url} answered ${zip}. When Convex has taken this release away, choose another one. ${HOW}`);
  const found = createHash("sha256").update(zip).digest("hex");
  if (found !== sha256[target]) {
    throw new Error(`${url} is not the file that was chosen: its SHA-256 is ${found}, not ${sha256[target]}. It was not run. ${HOW}`);
  }
  mkdirSync(folder, { recursive: true });
  // Named last, so that a run that is cut off leaves no half of a program.
  writeFileSync(`${program}.part`, onlyFileOf(zip), { mode: 0o755 });
  renameSync(`${program}.part`, program);
  return program;
}

/** What the tests alone need, and no program that they start. */
const KEYS = ["WORKOS_API_KEY", "E2E_PASSWORD", "VERCEL_AUTOMATION_BYPASS_SECRET", "GITHUB_TOKEN"];
const TO_CONVEX = ["CONVEX_DEPLOY_KEY", "CONVEX_DEPLOYMENT_TOKEN", "CONVEX_DEPLOYMENT"];

/**
 * The environment for Convex's CLI, in which it knows no other backend than the
 * one at `url`. Empty and not left out: the CLI takes what is missing from
 * .env.local, which names a developer's deployment.
 * @param {Record<string, string | undefined>} env
 * @param {{ url: string, adminKey: string }} backend
 */
export function envForCli(env, { url, adminKey }) {
  if (!url.startsWith("http://127.0.0.1:")) throw new Error(`${url} is not on this machine.`);
  for (const name of TO_CONVEX.slice(0, 2)) {
    if (env[name]) throw new Error(`${name} is set, a key to a deployment that is not on this machine. This run may have none: unset it.`);
  }
  return {
    ...withoutKeys(env),
    ...Object.fromEntries(TO_CONVEX.map((name) => [name, ""])),
    CONVEX_SELF_HOSTED_URL: url,
    CONVEX_SELF_HOSTED_ADMIN_KEY: adminKey,
  };
}

/** @param {Record<string, string | undefined>} env */
export const withoutKeys = (env) => Object.fromEntries(Object.entries(env).filter(([name]) => !KEYS.includes(name)));

/** A text without the values that nobody may read. @param {string} text @param {string[]} values */
export const hidden = (text, values) => values.reduce((shown, value) => (value ? shown.replaceAll(value, "[hidden]") : shown), text);
