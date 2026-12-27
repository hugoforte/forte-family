// @ts-check
// What the Worker does with one piece of AI Work (ADR-0006), free of timers
// and process state, so it is tested without a deployment or a model
// (lib.test.mjs). worker.mjs runs it in a loop.

/**
 * @typedef {{ id: string, kind: string, input: unknown, attempt: number }} Piece
 * @typedef {{ result: unknown } | { error: string }} Outcome
 * @typedef {Record<string, string | undefined>} Env
 * @typedef {(url: string, init: RequestInit) => Promise<Response>} Fetch
 */

// A model may think for a while; the deployment answers at once.
const MODEL_TIMEOUT_MS = 5 * 60 * 1000;
const DEPLOYMENT_TIMEOUT_MS = 30 * 1000;
// The deployment refuses a result above 64 KiB.
const MAX_RESULT_BYTES = 60 * 1024;

/**
 * How long to wait between asks when nothing waits, from POLL_SECONDS. Each ask
 * is two of the Convex team's calls, all day long: at one a minute, 9 percent of
 * the 1,000,000 that the free plan has in a month.
 * @param {string | undefined} value
 */
export function pollMsFrom(value) {
  if (value === undefined) return 60_000;
  const seconds = Number(value);
  if (value.trim() === "" || !Number.isFinite(seconds) || seconds <= 0) {
    throw new Error(`POLL_SECONDS must be a number of seconds above 0, not "${value}"`);
  }
  return seconds * 1000;
}

/**
 * Whether the process that started the Worker is gone, so the Worker should
 * end too rather than run on unseen (a stopped Windows task leaves it behind).
 * On Unix an orphan gets a new parent id; on Windows the id stays and the
 * process is gone.
 * @param {number} startPpid the parent id when the Worker started
 * @param {number} ppid the parent id now
 * @param {(pid: number, signal: 0) => unknown} kill process.kill
 */
export function parentGone(startPpid, ppid, kill) {
  if (ppid !== startPpid) return true;
  try {
    kill(startPpid, 0);
    return false;
  } catch (err) {
    return /** @type {NodeJS.ErrnoException} */ (err).code === "ESRCH";
  }
}

/** checkWorker -> CHECK_WORKER, for per-kind settings. @param {string} kind */
const envSuffix = (kind) => kind.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();

/**
 * An address without what may be secret in it (user, password, query), for
 * messages.
 * @param {string} url
 */
function shown(url) {
  try {
    const parsed = new URL(url);
    return `${parsed.origin}${parsed.pathname}`.replace(/\/$/, "");
  } catch {
    return "the model's address (AI_BASE_URL is not a URL)";
  }
}

/**
 * The OpenAI-compatible endpoint and model for a kind of AI Work: AI_BASE_URL,
 * AI_MODEL and AI_API_KEY, each overridden for one kind by the same name with
 * the kind appended (AI_MODEL_CHECK_WORKER). A local model may need no key.
 * A kind with its own endpoint uses only its own key: the default key belongs
 * to the default endpoint and never goes anywhere else.
 * @param {string} kind
 * @param {Env} env
 */
export function modelFor(kind, env) {
  const own = (/** @type {string} */ name) => env[`${name}_${envSuffix(kind)}`];
  const pick = (/** @type {string} */ name) => own(name) || env[name];
  const baseUrl = pick("AI_BASE_URL");
  const model = pick("AI_MODEL");
  const apiKey = own("AI_BASE_URL") ? own("AI_API_KEY") || undefined : pick("AI_API_KEY");
  for (const [name, value] of [
    ["AI_BASE_URL", baseUrl],
    ["AI_MODEL", model],
  ]) {
    if (!value) throw new Error(`Set ${name} (or ${name}_${envSuffix(kind)}) for ${kind} AI Work`);
  }
  return { baseUrl: /** @type {string} */ (baseUrl).replace(/\/$/, ""), model: /** @type {string} */ (model), apiKey };
}

/**
 * One chat completion. An empty reply is an error: the model was cut off or
 * gave nothing.
 * @param {ReturnType<typeof modelFor>} target
 * @param {string} prompt
 * @param {Fetch} fetchFn
 */
async function complete(target, prompt, fetchFn) {
  const res = await fetchFn(`${target.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {}) },
    body: JSON.stringify({ model: target.model, messages: [{ role: "user", content: prompt }] }),
    signal: AbortSignal.timeout(MODEL_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The model at ${shown(target.baseUrl)} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = /** @type {{ model?: string, choices?: { message?: { content?: string } }[] }} */ (await res.json());
  const text = (body.choices?.[0]?.message?.content ?? "").trim();
  if (!text) throw new Error(`The model at ${shown(target.baseUrl)} gave an empty reply`);
  return { model: body.model ?? target.model, text };
}

/** @type {Record<string, (piece: Piece, env: Env, fetchFn: Fetch) => Promise<unknown>>} */
const KINDS = {
  // A Parent's check that the Worker runs and reaches its model.
  async checkWorker(piece, env, fetchFn) {
    const started = Date.now();
    const { model, text } = await complete(modelFor(piece.kind, env), "Reply with the single word OK.", fetchFn);
    return { model, reply: text.slice(0, 100), ms: Date.now() - started };
  },
};

/**
 * Runs one piece. A failure of the model or of the piece is its error, sent
 * back to the deployment; it does not stop the Worker.
 * @param {Piece} piece
 * @param {Env} env
 * @param {Fetch} fetchFn
 * @returns {Promise<Outcome>}
 */
export async function runPiece(piece, env, fetchFn) {
  const run = Object.hasOwn(KINDS, piece.kind) ? KINDS[piece.kind] : undefined;
  if (!run) return { error: `This Worker cannot run ${piece.kind} AI Work yet: update it` };
  try {
    const result = await run(piece, env, fetchFn);
    if (JSON.stringify(result).length > MAX_RESULT_BYTES) return { error: `The result is larger than ${MAX_RESULT_BYTES} bytes` };
    return { result };
  } catch (err) {
    return { error: redact(/** @type {Error} */ (err).message, env) };
  }
}

/**
 * The credentials this Worker holds, as they may appear in a message: each
 * AI_BASE_URL's userinfo with its @ (any length, so nothing of it is left in
 * a URL), then every AI_API_KEY value and the userinfo's parts on their own.
 * Parts shorter than 3 characters are left, as removing them everywhere
 * would mangle the message.
 * @param {Env} env
 */
function secretsIn(env) {
  /** @type {string[]} */
  const withAt = [];
  /** @type {string[]} */
  const alone = [];
  for (const [name, value] of Object.entries(env)) {
    if (!value) continue;
    if (name.startsWith("AI_API_KEY")) alone.push(value);
    if (name.startsWith("AI_BASE_URL")) {
      // Up to the last @ before the path, as a password may hold an @.
      const userinfo = value.match(/^[a-z][a-z0-9+.-]*:\/\/([^/]*)@/i)?.[1];
      if (userinfo) {
        withAt.push(`${userinfo}@`);
        alone.push(userinfo, ...userinfo.split(":"));
      }
    }
  }
  const byLength = (/** @type {string} */ a, /** @type {string} */ b) => b.length - a.length;
  return { withAt: withAt.sort(byLength), alone: alone.filter((s) => s.length >= 3).sort(byLength) };
}

/**
 * A message with no credential of this Worker in it, sent on to the
 * deployment (fetch, for one, puts a URL it refuses, credentials and all, in
 * its message).
 * @param {string} message
 * @param {Env} env
 */
function redact(message, env) {
  const { withAt, alone } = secretsIn(env);
  let out = message;
  for (const secret of withAt) out = out.split(secret).join("");
  for (const secret of alone) out = out.split(secret).join("***");
  return out;
}

/**
 * Asks the deployment for the next piece, runs it and writes the outcome
 * back. False when nothing waits. Throws when the deployment cannot be
 * reached or refuses the Worker's key, which the loop reports and retries.
 * @param {{ url: string, token: string, env: Env }} config
 * @param {Fetch} fetchFn
 */
export async function workOnce(config, fetchFn) {
  /** @param {string} path @param {unknown} [body] */
  const call = (path, body) =>
    fetchFn(`${config.url}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(DEPLOYMENT_TIMEOUT_MS),
    });
  /** @param {string} path @param {Response} res */
  const fail = async (path, res) => {
    throw new Error(`${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  };

  const taken = await call("/worker/take");
  if (taken.status === 204) return false;
  if (!taken.ok) await fail("/worker/take", taken);
  const piece = /** @type {Piece} */ (await taken.json());
  const outcome = await runPiece(piece, config.env, fetchFn);
  const sent = await call("/worker/result", { id: piece.id, attempt: piece.attempt, ...outcome });
  // 409: the piece was handed out again while this try ran; drop the outcome.
  if (sent.ok || sent.status === 409) return true;
  if ((sent.status === 400 || sent.status === 413) && "result" in outcome) {
    // The deployment would not keep the result: tell the Parents why rather
    // than let the piece run again until its tries run out.
    const reason = `The deployment refused the result (${sent.status}): ${(await sent.text()).slice(0, 300)}`;
    const resent = await call("/worker/result", { id: piece.id, attempt: piece.attempt, error: reason });
    if (resent.ok || resent.status === 409) return true;
    await fail("/worker/result", resent);
  }
  await fail("/worker/result", sent);
  return true;
}
