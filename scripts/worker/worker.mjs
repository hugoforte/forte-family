// @ts-check
// The Family's Worker (ADR-0006): asks the deployment for AI Work, runs each
// piece on an OpenAI-compatible model and writes the result back. It only
// dials out. See docs/guides/worker.md.
//
//   FORTE_FAMILY_URL  the deployment's HTTP actions URL, https://<deployment>.convex.site
//   WORKER_TOKEN      the Worker's key; the deployment keeps only its SHA-256
//   AI_BASE_URL, AI_MODEL, AI_API_KEY (and per-kind overrides, see lib.mjs)
//   POLL_SECONDS      how often to ask when nothing waits (default 10)
import { parentGone, pollMsFrom, workOnce } from "./lib.mjs";

const url = process.env.FORTE_FAMILY_URL?.replace(/\/$/, "");
const token = process.env.WORKER_TOKEN;
if (!url || !token) throw new Error("Set FORTE_FAMILY_URL and WORKER_TOKEN (see docs/guides/worker.md)");
const pollMs = pollMsFrom(process.env.POLL_SECONDS);
const MAX_BACKOFF_MS = 5 * 60 * 1000;

// Stop between pieces: a piece cut off mid-run is handed out again later.
const stop = new AbortController();
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (stop.signal.aborted) process.exit(1);
    stop.abort();
    console.log(`${signal}: stopping after the current piece (send it again to stop now)`);
  });
}

/** Waits, but no longer than until a stop is asked. @param {number} ms */
const sleep = (ms) =>
  new Promise((resolve) => {
    // A stop asked while a piece ran has already fired its event.
    if (stop.signal.aborted) return resolve(undefined);
    const done = () => {
      clearTimeout(timer);
      stop.signal.removeEventListener("abort", done);
      resolve(undefined);
    };
    const timer = setTimeout(done, ms);
    stop.signal.addEventListener("abort", done);
  });

// --stop-with-parent: a wrapper that keeps the Worker running (Start-Worker.ps1)
// going away is a stop too, so the Worker never outlives it.
if (process.argv.includes("--stop-with-parent")) {
  const startPpid = process.ppid;
  setInterval(() => {
    if (!stop.signal.aborted && parentGone(startPpid, process.ppid, process.kill)) {
      console.log("The process that started the Worker is gone: stopping after the current piece");
      stop.abort();
    }
  }, 15_000).unref();
}

let backoff = pollMs;
console.log(`Worker asking ${url} for AI Work every ${pollMs / 1000} s`);
while (!stop.signal.aborted) {
  try {
    const worked = await workOnce({ url, token, env: process.env }, fetch);
    backoff = pollMs;
    if (!worked) await sleep(pollMs);
  } catch (err) {
    console.error(`${new Date().toISOString()} ${/** @type {Error} */ (err).message}; trying again in ${backoff / 1000} s`);
    await sleep(backoff);
    backoff = Math.min(backoff * 2, MAX_BACKOFF_MS);
  }
}
