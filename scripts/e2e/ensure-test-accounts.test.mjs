import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TEST_ACCOUNTS } from "../../convex/seedData";

// The script against a made-up WorkOS environment, which it asks over fetch.
const hoursAgo = (hours) => new Date(Date.now() - hours * 60 * 60 * 1000).toISOString();
const own = (n) => `e2e-form-0b9a1c52-6c1e-4a53-9f0e-2f6d3b7c8a1${n}@example.org`;
const CLIENT_ID = "client_of_the_previews";

let users;
let invitations;
let asked;
// The application of the environment that the key is of.
let clientId;
// How many sign-ins WorkOS refuses because there were too many.
let tooMany;

const json = (body, status = 200) => Response.json(body, { status });
async function workos(input, { method = "GET", body } = {}) {
  const { pathname, searchParams } = new URL(input);
  const sent = body && JSON.parse(body);
  asked.push(`${method} ${pathname}`);
  if (pathname === "/user_management/authenticate") {
    if (tooMany-- > 0) return json({ error: "rate_limit_exceeded" }, 429);
    const isRight = sent.client_id === clientId && users.some(({ email }) => email === sent.email) && sent.password === "a password";
    return isRight ? json({ refresh_token: "r" }) : json({ error: "invalid_client" }, 400);
  }
  const id = pathname.split("/")[3];
  if (pathname.startsWith("/user_management/users")) {
    if (method === "POST") users.push({ id: `user_${users.length}`, email: sent.email, created_at: hoursAgo(0) });
    if (method === "DELETE") users = users.filter((user) => user.id !== id);
    return json({ data: users.filter(({ email }) => !searchParams.has("email") || email === searchParams.get("email")) });
  }
  if (method === "POST") invitations.find((invitation) => invitation.id === id).state = "revoked";
  return json({ data: invitations });
}

async function run({ key = "sk_test_made_up", client = CLIENT_ID } = {}) {
  vi.resetModules();
  vi.stubEnv("WORKOS_API_KEY", key);
  vi.stubEnv("E2E_PASSWORD", "a password");
  vi.stubEnv("VITE_WORKOS_CLIENT_ID", client);
  await import("./ensure-test-accounts.mjs");
}
const changes = () => asked.filter((request) => request.startsWith("DELETE") || request.endsWith("/revoke"));

beforeEach(() => {
  clientId = CLIENT_ID;
  tooMany = 0;
  asked = [];
  users = [
    { id: "left", email: own(0), created_at: hoursAgo(2) },
    { id: "running", email: own(1), created_at: hoursAgo(0.5) },
    { id: "sam", email: "sam.marlowe@example.org", created_at: hoursAgo(1000) },
  ];
  invitations = [
    { id: "left", email: own(2), created_at: hoursAgo(2), state: "pending" },
    { id: "used", email: own(3), created_at: hoursAgo(2), state: "accepted" },
    { id: "sam", email: "sam.marlowe@example.org", created_at: hoursAgo(1000), state: "pending" },
  ];
  vi.stubGlobal("fetch", vi.fn(workos));
  vi.spyOn(console, "log").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("ensure-test-accounts", () => {
  it("makes the test accounts, and clears only what stopped runs left", async () => {
    await run();
    expect(users.map(({ email }) => email).sort()).toEqual([own(1), "sam.marlowe@example.org", ...Object.values(TEST_ACCOUNTS).map(({ email }) => email)].sort());
    expect(changes()).toEqual(["POST /user_management/invitations/left/revoke", "DELETE /user_management/users/left"]);
  });

  it.each(["sk_live_made_up", "sk_made_up", ""])("asks WorkOS nothing with the key %j, which is not one of a test environment", async (key) => {
    await expect(run({ key })).rejects.toThrow("WORKOS_API_KEY");
    expect(asked).toEqual([]);
  });

  it("asks WorkOS nothing without the application of the previews", async () => {
    await expect(run({ client: "" })).rejects.toThrow("VITE_WORKOS_CLIENT_ID");
    expect(asked).toEqual([]);
  });

  it("stops, and clears nothing, with the key of another environment than the previews'", async () => {
    clientId = "client_of_another";
    await expect(run()).rejects.toThrow("not the environment of the previews");
    expect(changes()).toEqual([]);
  });

  it("waits for its turn when other jobs signed the account in too often just now", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    tooMany = 2;
    const ran = run();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    await vi.advanceTimersByTimeAsync(20_000);
    await ran;
    expect(asked.filter((request) => request.endsWith("/authenticate"))).toHaveLength(3);
    expect(changes()).toHaveLength(2);
  });

  it("says so, and clears nothing, when its turn does not come", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    tooMany = Infinity;
    const refused = expect(run()).rejects.toThrow("no more sign-ins of a test account for now");
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    await vi.advanceTimersByTimeAsync(90_000);
    await refused;
    expect(changes()).toEqual([]);
  });
});
