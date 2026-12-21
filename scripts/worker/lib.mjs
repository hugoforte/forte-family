// @ts-check
// What the Worker does with one piece of AI Work (ADR-0006), free of timers
// and process state, so it is tested without a deployment or a model
// (lib.test.mjs). worker.mjs runs it in a loop.

/**
 * @typedef {{ id: string, kind: string, input: unknown }} Piece
 * @typedef {{ result: unknown } | { error: string }} Outcome
 * @typedef {Record<string, string | undefined>} Env
 * @typedef {(url: string, init: RequestInit) => Promise<Response>} Fetch
 */

/** checkWorker -> CHECK_WORKER, for per-kind settings. @param {string} kind */
const envSuffix = (kind) => kind.replace(/([a-z])([A-Z])/g, "$1_$2").toUpperCase();

/**
 * The OpenAI-compatible endpoint and model for a kind of AI Work: AI_BASE_URL,
 * AI_MODEL and AI_API_KEY, each overridden for one kind by the same name with
 * the kind appended (AI_MODEL_CHECK_WORKER). A local model may need no key.
 * @param {string} kind
 * @param {Env} env
 */
export function modelFor(kind, env) {
  const pick = (/** @type {string} */ name) => env[`${name}_${envSuffix(kind)}`] || env[name];
  const baseUrl = pick("AI_BASE_URL");
  const model = pick("AI_MODEL");
  for (const [name, value] of [
    ["AI_BASE_URL", baseUrl],
    ["AI_MODEL", model],
  ]) {
    if (!value) throw new Error(`Set ${name} (or ${name}_${envSuffix(kind)}) for ${kind} AI Work`);
  }
  return { baseUrl: /** @type {string} */ (baseUrl).replace(/\/$/, ""), model: /** @type {string} */ (model), apiKey: pick("AI_API_KEY") };
}

/**
 * One chat completion.
 * @param {ReturnType<typeof modelFor>} target
 * @param {string} prompt
 * @param {Fetch} fetchFn
 */
async function complete(target, prompt, fetchFn) {
  const res = await fetchFn(`${target.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(target.apiKey ? { Authorization: `Bearer ${target.apiKey}` } : {}) },
    body: JSON.stringify({ model: target.model, messages: [{ role: "user", content: prompt }], max_tokens: 16 }),
  });
  if (!res.ok) throw new Error(`The model at ${target.baseUrl} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  const body = /** @type {{ model?: string, choices?: { message?: { content?: string } }[] }} */ (await res.json());
  return { model: body.model ?? target.model, text: (body.choices?.[0]?.message?.content ?? "").trim() };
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
    return { result: await run(piece, env, fetchFn) };
  } catch (err) {
    return { error: /** @type {Error} */ (err).message };
  }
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
  const call = async (path, body) => {
    const res = await fetchFn(`${config.url}${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.token}` },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    if (!res.ok && res.status !== 409) throw new Error(`${path} answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return res;
  };
  const taken = await call("/worker/take");
  if (taken.status === 204) return false;
  const piece = /** @type {Piece} */ (await taken.json());
  const outcome = await runPiece(piece, config.env, fetchFn);
  // 409: the piece was handed out again while this one ran; drop the outcome.
  await call("/worker/result", { id: piece.id, ...outcome });
  return true;
}
