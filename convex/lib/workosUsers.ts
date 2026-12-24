// The WorkOS users Members sign in as. AuthKit lets in only an email address
// that has one once sign-up is off, so each Member needs one.
import { env } from "../_generated/server";
import type { SignInSetupReason } from "../schema";
import { normalizeEmail } from "./email";

const USERS_URL = "https://api.workos.com/user_management/users";
const TIMEOUT_MS = 15_000;

// Why WorkOS has no user for an address. The message goes to the logs, so it
// never holds the address or WorkOS's own words, which may repeat it.
export class WorkosUserFailure extends Error {
  constructor(
    readonly reason: SignInSetupReason,
    message: string,
  ) {
    super(message);
  }
}

function reasonFor(method: "GET" | "POST", status: number): SignInSetupReason {
  if (status === 401 || status === 403) return "keyRefused";
  if (method === "POST" && (status === 400 || status === 422)) return "addressRefused";
  return "unavailable";
}

async function call(method: "GET" | "POST", url: string, body?: object): Promise<unknown> {
  let response: Response;
  let answer: unknown;
  try {
    response = await fetch(url, {
      method,
      headers: { Authorization: `Bearer ${env.WORKOS_API_KEY}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    answer = response.ok ? await response.json() : undefined;
  } catch (err) {
    // The error's name only: its message may hold the URL, and so the address.
    throw new WorkosUserFailure("unavailable", `WorkOS gave no answer to a ${method} of users (${err instanceof Error ? err.name : "unknown error"})`);
  }
  if (!response.ok) throw new WorkosUserFailure(reasonFor(method, response.status), `WorkOS answered a ${method} of users with HTTP ${response.status}`);
  return answer;
}

async function hasWorkosUser(email: string): Promise<boolean> {
  const answer = (await call("GET", `${USERS_URL}?email=${encodeURIComponent(email)}`)) as { data?: { email?: string }[] } | null;
  if (!Array.isArray(answer?.data)) throw new WorkosUserFailure("unavailable", "WorkOS's list of users was not a list");
  return answer.data.some((user) => user.email !== undefined && normalizeEmail(user.email) === email);
}

// Makes sure WorkOS has a user with this address, and changes nothing about
// one that exists. WorkOS keeps an address to one user and takes no
// idempotency key here, so when making one fails, the address is looked up
// again: another try may have made it, or the answer to this one was lost.
//
// The address is not marked verified: AuthKit makes the person prove it when
// they sign in, and only a verified address links to a Member. The name stays
// here, since WorkOS does not need it (ADR-0003).
export async function ensureWorkosUser(email: string): Promise<void> {
  // Previews and dev, the only deployments with ALLOW_DEMO_SEED, pretend: the
  // end-to-end tests add made-up Members on every run.
  if (env.ALLOW_DEMO_SEED === "true") return;
  if (await hasWorkosUser(email)) return;
  try {
    await call("POST", USERS_URL, { email });
  } catch (err) {
    if (!(await hasWorkosUser(email))) throw err;
  }
}
