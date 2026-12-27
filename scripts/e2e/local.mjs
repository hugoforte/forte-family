// @ts-check
// Runs the browser tests against the whole app on this machine: Convex's own
// backend with the functions of this checkout and the made-up Family, and the app
// as it is built for a deployment. Only the sign-in is outside, at the WorkOS
// staging environment.
//
//   npm run test:e2e:local -- --project=parent
//
// The arguments go to Playwright. Without a --project it runs all but the ones for
// a deployment and the one on trial. It needs WORKOS_API_KEY (the staging
// environment's), E2E_PASSWORD and VITE_WORKOS_CLIENT_ID, the last one also from
// .env.local.
//
// The backend listens on this machine only, and holds the staging key while it
// runs. A key stays in a backend's files even when it is unset, so they are in one
// folder that nothing uploads or caches, and that is deleted before and after. A
// run that is killed, as at a limit of limited.mjs, leaves it for the next one.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { join } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import webpush from "web-push";
import { envForCli, getBackend, hidden, withoutKeys } from "./local-backend.mjs";
import { takeTurn } from "./local-lock.mjs";

const PORT = 3210;
const SITE_PORT = 3211;
// The one address on a PC that the staging environment lets a sign-in come back to.
const APP_PORT = 5173;
const APP = `http://localhost:${APP_PORT}`;
const PROJECTS = ["guest", "parent", "child", "family", "phone-small", "phone-large"].map((name) => `--project=${name}`);

const root = fileURLToPath(new URL("../../", import.meta.url));
const kept = join(root, "node_modules/.cache/forte-family-e2e");
const state = join(kept, "state");

/** @type {import("node:child_process").ChildProcess[]} */
const running = [];
// Only in this run's turn and when its ports are free: until then the folder may be
// another run's, or that of a backend which outlived one.
let isStateOurs = false;
const started = Date.now();
/** @param {string} what */
const say = (what) => console.log(`${((Date.now() - started) / 1000).toFixed(1)} s: ${what}`);

/** @param {number} port */
async function refuseTaken(port) {
  const socket = connect({ port, host: "localhost" });
  const isTaken = await new Promise((resolve) => socket.once("connect", () => resolve(true)).once("error", () => resolve(false)));
  socket.destroy();
  if (isTaken) throw new Error(`Port ${port} is taken. Stop what uses it first, such as npm run dev.`);
}

/** @param {string} what @param {import("node:child_process").ChildProcess} child @param {() => Promise<boolean>} isUp */
async function untilUp(what, child, isUp) {
  for (const end = Date.now() + 60_000; Date.now() < end; await wait(100)) {
    if (child.exitCode !== null) throw new Error(`${what} ended with ${child.exitCode} before it was up.`);
    if (await isUp().catch(() => false)) return;
  }
  throw new Error(`${what} was not up in a minute.`);
}

/**
 * Runs Convex's CLI and shows what it says only when it fails.
 * @param {string[]} args @param {Record<string, string | undefined>} env @param {{ input?: string, secrets?: string[] }} [options]
 */
async function convex(args, env, { input = "", secrets = [] } = {}) {
  const child = spawn(process.execPath, ["node_modules/convex/bin/main.js", ...args], { cwd: root, env, stdio: "pipe" });
  running.push(child);
  let said = "";
  for (const out of [child.stdout, child.stderr]) out.setEncoding("utf8").on("data", (text) => (said += text));
  child.stdin.end(input);
  const code = await new Promise((resolve, reject) => child.once("error", reject).once("close", resolve));
  if (code !== 0) throw new Error(`"convex ${args.slice(0, 2).join(" ")}" ended with ${code}. The reason is in the log of this step.\n${hidden(said, secrets)}`);
}

async function stop() {
  // Windows deletes no file that a program still holds.
  await Promise.all(
    running.map(async (child) => {
      if (child.exitCode !== null || child.signalCode !== null) return;
      const isOver = once(child, "exit");
      child.kill();
      await Promise.race([isOver, wait(5_000)]);
    }),
  );
  if (isStateOurs) rmSync(state, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 });
}

/** @param {string[]} args @returns {Promise<number>} */
async function main(args) {
  if (existsSync(join(root, ".env.local"))) process.loadEnvFile(join(root, ".env.local"));
  const { WORKOS_API_KEY = "", E2E_PASSWORD = "", VITE_WORKOS_CLIENT_ID = "" } = process.env;
  for (const [name, value] of Object.entries({ WORKOS_API_KEY, E2E_PASSWORD, VITE_WORKOS_CLIENT_ID })) if (!value) throw new Error(`Missing ${name}`);

  // Held until this program ends, which is after stop().
  await takeTurn();
  for (const port of [PORT, SITE_PORT, APP_PORT]) await refuseTaken(port);
  isStateOurs = true;
  rmSync(state, { recursive: true, force: true });
  mkdirSync(state, { recursive: true });

  const program = await getBackend(kept);
  say("the backend's program is here");
  const name = `e2e-${randomUUID()}`;
  const secret = randomBytes(32).toString("hex");
  const identity = ["--instance-name", name, "--instance-secret", secret];
  const url = `http://127.0.0.1:${PORT}`;
  const env = envForCli(process.env, { url, adminKey: execFileSync(program, ["keygen", "admin-key", ...identity], { encoding: "utf8" }).trim() });

  const log = join(state, "backend.log");
  const out = openSync(log, "w");
  const backend = spawn(
    program,
    ["--interface", "127.0.0.1", "--port", `${PORT}`, "--site-proxy-port", `${SITE_PORT}`, ...identity, "--disable-beacon", "--local-storage", join(state, "files"), join(state, "db.sqlite3")],
    { cwd: root, env: withoutKeys(process.env), stdio: ["ignore", out, out] },
  );
  running.push(backend);
  try {
    // Its own name, so that no other backend is taken for it.
    await untilUp("The backend", backend, async () => (await (await fetch(`${url}/instance_name`)).text()) === name);
  } catch (error) {
    // It has been given nothing yet but its own secret, so the log can be shown.
    console.error(hidden(readFileSync(log, "utf8").slice(-4_000), [secret]));
    throw error;
  }
  say("the backend is up");

  const { publicKey, privateKey } = webpush.generateVAPIDKeys();
  const variables = {
    WORKOS_CLIENT_ID: VITE_WORKOS_CLIENT_ID,
    WORKOS_API_KEY,
    ALLOW_DEMO_SEED: "true",
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: "https://family.example.org",
  };
  const input = Object.entries(variables).map(([key, value]) => `${key}=${value}\n`).join("");
  await convex(["env", "set"], env, { input, secrets: [WORKOS_API_KEY, privateKey] });
  await convex(["deploy", "--yes", "--typecheck", "disable", "--codegen", "disable", "--cmd", "npm run build"], env);
  await convex(["run", "seed:preview"], env);
  say("the functions are deployed, the app is built and the made-up Family is there");

  const web = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", `${APP_PORT}`, "--strictPort"], { cwd: root, env: withoutKeys(process.env), stdio: ["ignore", "ignore", "inherit"] });
  running.push(web);
  await untilUp("The app", web, async () => (await fetch(APP)).ok);
  say("the app is up");

  const tests = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...(args.some((arg) => arg.startsWith("--project")) ? [] : PROJECTS), ...args], {
    cwd: root,
    env: { ...process.env, PLAYWRIGHT_BASE_URL: APP, VERCEL_AUTOMATION_BYPASS_SECRET: "" },
    stdio: "inherit",
  });
  running.push(tests);
  // Without the backend each test would wait for its own time limit, three times.
  const code = await Promise.race([
    new Promise((resolve, reject) => tests.once("error", reject).once("exit", resolve)),
    once(backend, "exit").then(([code]) => Promise.reject(new Error(`The backend ended with ${code} during the tests.`))),
  ]);
  say(`the tests ended with ${code}`);
  return code ?? 1;
}

for (const signal of /** @type {const} */ (["SIGINT", "SIGTERM", "SIGHUP"])) process.once(signal, () => void stop().finally(() => process.exit(1)));
let code = 1;
try {
  code = await main(process.argv.slice(2));
} catch (error) {
  const { message } = /** @type {Error} */ (error);
  console.error(message);
  // On the pull request's page, as Playwright does with a test that fails.
  if (process.env.GITHUB_ACTIONS) console.log(`::error title=The browser tests did not run to their end::${message.split("\n")[0]}`);
} finally {
  await stop();
}
process.exit(code);
