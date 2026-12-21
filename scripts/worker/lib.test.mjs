import { describe, expect, test } from "vitest";
import { modelFor, runPiece, workOnce } from "./lib.mjs";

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

describe("modelFor", () => {
  test("uses the default model unless the kind has its own", () => {
    expect(modelFor("checkWorker", env)).toEqual({ baseUrl: "http://model.local/v1", model: "small-model", apiKey: "k" });
    expect(
      modelFor("checkWorker", { ...env, AI_MODEL_CHECK_WORKER: "tiny", AI_BASE_URL_CHECK_WORKER: "http://other/v1" }),
    ).toEqual({ baseUrl: "http://other/v1", model: "tiny", apiKey: "k" });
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
    const outcome = await runPiece({ id: "w1", kind: "checkWorker", input: {} }, env, fn);
    expect(outcome).toEqual({ result: { model: "small-model-2", reply: "OK", ms: expect.any(Number) } });
    expect(calls[0].url).toBe("http://model.local/v1/chat/completions");
    expect(calls[0].init.headers).toMatchObject({ Authorization: "Bearer k" });
    expect(JSON.parse(String(calls[0].init.body))).toMatchObject({ model: "small-model" });
  });

  test("turns a model's refusal into the piece's error", async () => {
    const { fn } = fakeFetch([() => new Response("bad key", { status: 401 })]);
    expect(await runPiece({ id: "w1", kind: "checkWorker", input: {} }, env, fn)).toEqual({
      error: "The model at http://model.local/v1 answered 401: bad key",
    });
  });

  test("says when it does not know a kind", async () => {
    const { fn } = fakeFetch([]);
    expect(await runPiece({ id: "w1", kind: "writeTranscript", input: {} }, env, fn)).toEqual({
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

  test("takes a piece, runs it and writes the result back", async () => {
    const { fn, calls } = fakeFetch([
      () => Response.json({ id: "w1", kind: "checkWorker", input: {} }),
      () => Response.json({ model: "m", choices: [{ message: { content: "OK" } }] }),
      () => Response.json({ ok: true }),
    ]);
    expect(await workOnce(config, fn)).toBe(true);
    expect(calls[2].url).toBe("https://example-family.convex.site/worker/result");
    expect(JSON.parse(String(calls[2].init.body))).toMatchObject({ id: "w1", result: { model: "m", reply: "OK" } });
  });

  test("fails loudly when the deployment refuses its key", async () => {
    const { fn } = fakeFetch([() => new Response('{"error":"Not the Worker\'s key"}', { status: 401 })]);
    await expect(workOnce(config, fn)).rejects.toThrow("/worker/take answered 401");
  });
});
