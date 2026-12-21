import { describe, expect, test } from "vitest";
import { modelFor, parentGone, pollMsFrom, runPiece, workOnce } from "./lib.mjs";

const env = { AI_BASE_URL: "http://model.local/v1", AI_MODEL: "small-model", AI_API_KEY: "k" };

/**
 * A fetch that answers from a list of handlers, recording every call.
 * @param {((url: string, init: RequestInit) => Response)[]} answers
 */
function fakeFetch(answers) {
  /** @type {{ url: string, init: RequestInit }[]} */
  const calls = [];
  const fn = async (/** @type {string} */ url, /** @type {RequestInit} */ init) => {
    calls.push({ url, init });
    const answer = answers.shift();
    if (!answer) throw new Error(`Unexpected fetch of ${url}`);
    return answer(url, init);
  };
  return { fn, calls };
}

describe("pollMsFrom", () => {
  test("asks every 10 seconds unless told otherwise", () => {
    expect(pollMsFrom(undefined)).toBe(10_000);
    expect(pollMsFrom("2.5")).toBe(2_500);
  });

  test.each(["", "0", "-1", "soon"])("refuses POLL_SECONDS=%j", (value) => {
    expect(() => pollMsFrom(value)).toThrow(`POLL_SECONDS must be a number of seconds above 0, not "${value}"`);
  });
});

describe("parentGone", () => {
  const alive = () => true;
  const gone = () => {
    throw Object.assign(new Error("no such process"), { code: "ESRCH" });
  };

  test("says the process that started the Worker is gone, however the system shows it", () => {
    expect(parentGone(100, 100, alive)).toBe(false);
    // Unix: an orphan gets a new parent.
    expect(parentGone(100, 1, alive)).toBe(true);
    // Windows: the parent id stays, the process does not.
    expect(parentGone(100, 100, gone)).toBe(true);
  });

  test("treats a parent it may not signal as alive", () => {
    const denied = () => {
      throw Object.assign(new Error("not permitted"), { code: "EPERM" });
    };
    expect(parentGone(100, 100, denied)).toBe(false);
  });
});

describe("modelFor", () => {
  test("uses the default model unless the kind has its own", () => {
    expect(modelFor("checkWorker", env)).toEqual({ baseUrl: "http://model.local/v1", model: "small-model", apiKey: "k" });
    expect(
      modelFor("checkWorker", { ...env, AI_MODEL_CHECK_WORKER: "tiny", AI_BASE_URL_CHECK_WORKER: "http://other/v1" }),
    ).toEqual({ baseUrl: "http://other/v1", model: "tiny", apiKey: undefined });
    expect(modelFor("checkWorker", { ...env, AI_MODEL_CHECK_WORKER: "tiny" })).toEqual({
      baseUrl: "http://model.local/v1",
      model: "tiny",
      apiKey: "k",
    });
  });

  test("never sends the default key to a kind's own endpoint", () => {
    expect(modelFor("checkWorker", { ...env, AI_BASE_URL_CHECK_WORKER: "http://local/v1" })).toEqual({
      baseUrl: "http://local/v1",
      model: "small-model",
      apiKey: undefined,
    });
    expect(
      modelFor("checkWorker", { ...env, AI_BASE_URL_CHECK_WORKER: "http://local/v1", AI_API_KEY_CHECK_WORKER: "k2" }).apiKey,
    ).toBe("k2");
  });

  test("says what is missing", () => {
    expect(() => modelFor("checkWorker", { AI_MODEL: "m" })).toThrow("Set AI_BASE_URL (or AI_BASE_URL_CHECK_WORKER)");
  });
});

describe("runPiece", () => {
  test("checks the Worker by asking its model for one word", async () => {
    const { fn, calls } = fakeFetch([
      () => Response.json({ model: "small-model-2", choices: [{ message: { content: " OK\n" } }] }),
    ]);
    const outcome = await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, env, fn);
    expect(outcome).toEqual({ result: { model: "small-model-2", reply: "OK", ms: expect.any(Number) } });
    expect(calls[0].url).toBe("http://model.local/v1/chat/completions");
    expect(calls[0].init.headers).toMatchObject({ Authorization: "Bearer k" });
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ model: "small-model" });
  });

  test("turns a model's refusal into the piece's error", async () => {
    const { fn } = fakeFetch([() => new Response("bad key", { status: 401 })]);
    expect(await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, env, fn)).toEqual({
      error: "The model at http://model.local/v1 answered 401: bad key",
    });
  });

  test("leaves the answer's length to the model, and gives up on a model that hangs", async () => {
    const { fn, calls } = fakeFetch([() => Response.json({ choices: [{ message: { content: "OK" } }] })]);
    await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, env, fn);
    expect(JSON.parse(String(calls[0].init.body))).not.toHaveProperty("max_tokens");
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
  });

  test("calls an empty reply an error", async () => {
    const { fn } = fakeFetch([() => Response.json({ choices: [{ message: { content: "  " } }] })]);
    expect(await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, env, fn)).toEqual({
      error: "The model at http://model.local/v1 gave an empty reply",
    });
  });

  test("keeps credentials in the model's address out of its errors", async () => {
    const { fn } = fakeFetch([() => new Response("down", { status: 503 })]);
    const secretEnv = { ...env, AI_BASE_URL: "https://user:secret@model.example/v1?key=secret2" };
    const outcome = await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, secretEnv, fn);
    expect(outcome).toEqual({ error: "The model at https://model.example/v1 answered 503: down" });
  });

  test("keeps credentials out of errors that fetch itself throws", async () => {
    const fn = async (/** @type {string} */ url) => {
      throw new TypeError(`Request cannot be constructed from a URL that includes credentials: ${url}`);
    };
    const secretEnv = { ...env, AI_BASE_URL: "https://user:secret@model.example/v1" };
    const outcome = await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, secretEnv, fn);
    expect(JSON.stringify(outcome)).not.toContain("secret");
    expect(outcome).toEqual({
      error: "Request cannot be constructed from a URL that includes credentials: https://model.example/v1/chat/completions",
    });
    // A password may hold an @ of its own.
    const twoAts = { ...env, AI_BASE_URL: "https://user:sec@ret@model.example/v1" };
    const second = await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, twoAts, fn);
    expect(JSON.stringify(second)).not.toContain("ret@");
    expect(JSON.stringify(second)).toContain("https://model.example/v1/chat/completions");
    // Or whitespace: the configured credentials go, whatever they hold.
    const spaced = { ...env, AI_BASE_URL: "https://us er:se cret@model.example/v1" };
    const third = await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, spaced, fn);
    expect(JSON.stringify(third)).not.toMatch(/se cret|cret@|us er/);
    // Or is short.
    const short = { ...env, AI_BASE_URL: "https://xy@model.example/v1" };
    const fourth = await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, short, fn);
    expect(fourth).toEqual({
      error: "Request cannot be constructed from a URL that includes credentials: https://model.example/v1/chat/completions",
    });
  });

  test("keeps the API key out of any error", async () => {
    const fn = async () => {
      throw new Error("proxy refused Authorization: Bearer k-secret-123");
    };
    const outcome = await runPiece({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }, { ...env, AI_API_KEY: "k-secret-123" }, fn);
    expect(outcome).toEqual({ error: "proxy refused Authorization: Bearer ***" });
  });

  test("says when it does not know a kind", async () => {
    const { fn } = fakeFetch([]);
    expect(await runPiece({ id: "w1", kind: "writeTranscript", input: {}, attempt: 1 }, env, fn)).toEqual({
      error: "This Worker cannot run writeTranscript AI Work yet: update it",
    });
  });
});

describe("workOnce", () => {
  const config = { url: "https://example-family.convex.site", token: "t", env };

  test("does nothing when no AI Work waits", async () => {
    const { fn, calls } = fakeFetch([() => new Response(null, { status: 204 })]);
    expect(await workOnce(config, fn)).toBe(false);
    expect(calls[0]).toMatchObject({ url: "https://example-family.convex.site/worker/take" });
    expect(calls[0].init.headers).toMatchObject({ Authorization: "Bearer t" });
  });

  test("takes a piece, runs it and writes the result back for its try", async () => {
    const { fn, calls } = fakeFetch([
      () => Response.json({ id: "w1", kind: "checkWorker", input: {}, attempt: 2 }),
      () => Response.json({ model: "m", choices: [{ message: { content: "OK" } }] }),
      () => Response.json({ ok: true }),
    ]);
    expect(await workOnce(config, fn)).toBe(true);
    expect(calls[2].url).toBe("https://example-family.convex.site/worker/result");
    expect(JSON.parse(String(calls[2].init.body))).toMatchObject({ id: "w1", attempt: 2, result: { model: "m", reply: "OK" } });
    expect(calls[0].init.signal).toBeInstanceOf(AbortSignal);
    expect(calls[2].init.signal).toBeInstanceOf(AbortSignal);
  });

  test("drops the outcome when another try holds the piece", async () => {
    const { fn, calls } = fakeFetch([
      () => Response.json({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }),
      () => Response.json({ choices: [{ message: { content: "OK" } }] }),
      () => new Response('{"error":"This try no longer holds that piece"}', { status: 409 }),
    ]);
    expect(await workOnce(config, fn)).toBe(true);
    expect(calls).toHaveLength(3);
  });

  test.each([400, 413])("sends the deployment's refusal (%i) back as the piece's error", async (status) => {
    const { fn, calls } = fakeFetch([
      () => Response.json({ id: "w1", kind: "checkWorker", input: {}, attempt: 1 }),
      () => Response.json({ choices: [{ message: { content: "OK" } }] }),
      () => new Response('{"error":"That result does not fit"}', { status }),
      () => Response.json({ ok: true }),
    ]);
    expect(await workOnce(config, fn)).toBe(true);
    expect(JSON.parse(String(calls[3].init.body))).toEqual({
      id: "w1",
      attempt: 1,
      error: `The deployment refused the result (${status}): {"error":"That result does not fit"}`,
    });
  });

  test("fails loudly when the deployment refuses its key", async () => {
    const { fn } = fakeFetch([() => new Response('{"error":"Not the Worker\'s key"}', { status: 401 })]);
    await expect(workOnce(config, fn)).rejects.toThrow("/worker/take answered 401");
  });
});
