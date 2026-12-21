// The Worker's only way in (ADR-0006): with its key it takes AI Work and
// writes results back, and can do nothing else. The deployment keeps only
// the key's SHA-256, in WORKER_TOKEN_SHA256; unset, no Worker can connect.
import { env, httpAction } from "./_generated/server";
import { internal } from "./_generated/api";

const MAX_RESULT_BYTES = 64 * 1024;

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Compares every character, so the time taken says nothing about the key.
function sameText(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

// Null when the request carries the Worker's key, else the response to give.
async function refuseUnlessWorker(request: Request): Promise<Response | null> {
  const expected = env.WORKER_TOKEN_SHA256?.trim().toLowerCase();
  if (!expected) return json({ error: "No Worker is set up for this deployment" }, 404);
  if (!/^[0-9a-f]{64}$/.test(expected)) throw new Error("WORKER_TOKEN_SHA256 must be 64 hexadecimal characters");
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token || !sameText(await sha256Hex(token), expected)) return json({ error: "Not the Worker's key" }, 401);
  return null;
}

export const take = httpAction(async (ctx, request) => {
  const refused = await refuseUnlessWorker(request);
  if (refused) return refused;
  const piece = await ctx.runMutation(internal.aiWork.take, {});
  return piece ? json(piece) : new Response(null, { status: 204, headers: { "Cache-Control": "no-store" } });
});

export const result = httpAction(async (ctx, request) => {
  const refused = await refuseUnlessWorker(request);
  if (refused) return refused;
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_RESULT_BYTES) return json({ error: "Result too large" }, 413);
  let body: unknown;
  try {
    body = JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return json({ error: "Not JSON" }, 400);
  }
  const { id, attempt, result, error } = (typeof body === "object" && body !== null ? body : {}) as Record<string, unknown>;
  const hasResult = result !== undefined;
  const hasError = typeof error === "string";
  if (typeof id !== "string" || typeof attempt !== "number" || hasResult === hasError) {
    return json({ error: "Send the piece's id, its attempt, and either a result or an error" }, 400);
  }
  const outcome = await ctx.runMutation(internal.aiWork.finish, {
    id,
    attempt,
    ...(hasError ? { error: error as string } : { result: JSON.stringify(result) }),
  });
  if (outcome === "badResult") return json({ error: "That result does not fit its kind of AI Work" }, 400);
  if (outcome === "notHeld") {
    return json({ error: "This try no longer holds that piece: it was finished or handed out again" }, 409);
  }
  return json({ ok: true });
});
