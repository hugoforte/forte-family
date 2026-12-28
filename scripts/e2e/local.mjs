// @ts-check
// Runs the browser tests against the whole app on this machine: Convex's own
// backend with the functions of this checkout and the made-up Family, and the app
// as it is built for a deployment. Only the sign-in is outside, at the WorkOS
// staging environment.
//
//   npm run test:e2e:local -- --project=parent
//
// The arguments go to Playwright. Without a --project it runs those of
// local-projects.mjs: all but sign-out, the ones for a deployment and the one on
// trial. It needs WORKOS_API_KEY (the staging
// environment's), E2E_PASSWORD and VITE_WORKOS_CLIENT_ID, the last one also from
// .env.local.
//
// With --data=<file>.zip the made-up Family gets older from run to run, as the live
// one does: the backend gets the data of that file before it gets the code, and when
// all tests have passed the file becomes an export of what is there then, unless a
// key or a token is in it (local-data.mjs). Without the file it starts anew.
//
// The backend listens on this machine only, and holds the staging key while it
// runs. A key stays in a backend's files even when it is unset, so they are in one
// folder that nothing uploads or caches, and that is deleted before and after. A
// run that is killed, as at a limit of limited.mjs, leaves it for the next one.
import { execFileSync, spawn } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, existsSync, mkdirSync, openSync, readFileSync, rmSync } from "node:fs";
import { connect } from "node:net";
import { join, resolve as fullPath } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import webpush from "web-push";
import { envForCli, getBackend, hidden, withoutKeys } from "./local-backend.mjs";
import { keepExport } from "./local-data.mjs";
import { takeTurn } from "./local-lock.mjs";
import { PROJECTS } from "./local-projects.mjs";

const PORT = 3210;
const SITE_PORT = 3211;
// The one address on a PC that the staging environment lets a sign-in come back to.
const APP_PORT = 5173;
const APP = `http://localhost:${APP_PORT}`;

const root = fileURLToPath(new URL("../../", import.meta.url));
const kept = join(root, "node_modules/.cache/forte-family-e2e");
const state = join(kept, "state");

/** @type {import("node:child_process").ChildProcess[]} */
const running = [];
// Only in this run's turn and when its ports are free: until then the folder may be
// another run's, or that of a backend which outlived one.
let isStateOurs = false;
// What this run is doing. Fixed words: they may be shown to anyone.
let doing = "starting the backend";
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

/** @param {string[]} given @returns {Promise<number>} */
async function main(given) {
  const DATA = "--data=";
  const args = given.filter((arg) => !arg.startsWith(DATA));
  const dataArg = given.find((arg) => arg.startsWith(DATA))?.slice(DATA.length);
  if (dataArg !== undefined && !dataArg.endsWith(".zip")) throw new Error(`${DATA} needs the name of a .zip file`);
  const data = dataArg && fullPath(dataArg);
  const isKept = Boolean(data && existsSync(data));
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
  const adminKey = execFileSync(program, ["keygen", "admin-key", ...identity], { encoding: "utf8" }).trim();
  const env = envForCli(process.env, { url, adminKey });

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
    // No such AuthKit is there. With it the page "Your Agent" has an address to copy.
    WORKOS_AUTHKIT_DOMAIN: "authkit.example.org",
  };
  const input = Object.entries(variables).map(([key, value]) => `${key}=${value}\n`).join("");
  if (data && isKept) {
    doing = "giving the backend the kept data";
    await convex(["import", data, "--yes"], env);
    say("the backend has the kept data");
  } else if (data) {
    say("no data is kept: the made-up Family starts anew");
    // On the page of the run: it is green, and yet no old data met the new code.
    if (process.env.GITHUB_ACTIONS) console.log("::notice title=The made-up Family starts anew::There was no kept data, or a person asked for a new start. So this run does not show whether the change fits older data. The next one starts from what this one keeps.");
  }
  doing = "setting the variables";
  await convex(["env", "set"], env, { input, secrets: [WORKOS_API_KEY, privateKey] });
  // Here Convex refuses a schema that rows of older versions do not fit.
  doing = isKept ? "building the app and deploying the code onto the kept data" : "building the app and deploying the code";
  await convex(["deploy", "--yes", "--typecheck", "disable", "--codegen", "disable", "--cmd", "npm run build"], env);
  doing = "making the made-up Family";
  await convex(["run", "seed:preview"], env);
  // As the timer does on the live app, which this backend has not. Without it the
  // made-up calendars end some months after the Family started.
  if (isKept) await convex(["run", "connections:pollDue"], env);
  say("the functions are deployed, the app is built and the made-up Family is there");

  doing = "starting the app";
  const web = spawn(process.execPath, ["node_modules/vite/bin/vite.js", "preview", "--port", `${APP_PORT}`, "--strictPort"], { cwd: root, env: withoutKeys(process.env), stdio: ["ignore", "ignore", "inherit"] });
  running.push(web);
  await untilUp("The app", web, async () => (await fetch(APP)).ok);
  say("the app is up");

  doing = "running the tests";
  const tests = spawn(process.execPath, ["node_modules/@playwright/test/cli.js", "test", ...(args.some((arg) => arg.startsWith("--project")) ? [] : PROJECTS.map((name) => `--project=${name}`)), ...args], {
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
  if (data && code === 0) {
    doing = "exporting the data for the next run";
    const path = join(state, "export.zip");
    await convex(["export", "--include-file-storage", "--path", path], env);
    const bytes = keepExport(path, data, {
      "the staging key": WORKOS_API_KEY,
      "the test password": E2E_PASSWORD,
      "the private key for push notifications": privateKey,
      "the backend's admin key": adminKey.slice(adminKey.indexOf("|") + 1),
      "the backend's own secret": secret,
    });
    say(`the data is kept for the next run (${Math.ceil(bytes / 1024)} KB, no key and no token in it)`);
  }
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
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `stopped-while=${doing}\n`);
} finally {
  await stop();
}
process.exit(code);
