import { setTimeout as wait } from "node:timers/promises";
import { test, type Page } from "@playwright/test";
import { testKey } from "../scripts/e2e/staging.mjs";

// The AuthKit application the deployment under test signs in to: the one
// the previews and dev use. From .env.local locally, a repo variable in CI.
export function workosClientId(): string {
  const id = process.env.VITE_WORKOS_CLIENT_ID;
  if (!id) throw new Error("Signing in needs VITE_WORKOS_CLIENT_ID (.env.local, or the repo variable in CI)");
  return id;
}

const AGAIN_MS = 10_000;
const MOST_WAITS = 9;

// WorkOS takes 10 sign-ins a minute for one address, and all jobs of all pull
// requests sign in the same three. A refused one waits for its turn, and its test
// gets that much more time.
type Method = "GET" | "POST" | "PUT" | "DELETE";
async function callWorkos(method: Method, path: string, body?: object): Promise<Response> {
  const apiKey = testKey(process.env.WORKOS_API_KEY);
  for (let waits = 0; ; waits++) {
    const res = await fetch(`https://api.workos.com${path}`, {
      method,
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: body && JSON.stringify(body),
    });
    if (res.status !== 429 || waits === MOST_WAITS) return res;
    test.info().setTimeout(test.info().timeout + AGAIN_MS);
    await wait(AGAIN_MS);
  }
}

// Asks WorkOS's staging environment. An error never holds WorkOS's own words,
// which may repeat what was asked.
async function askWorkos<T>(method: Method, path: string, body?: object): Promise<T> {
  const res = await callWorkos(method, path, body);
  if (!res.ok) throw new Error(`WorkOS answered ${res.status} to a ${method} of ${path.split("?")[0]}`);
  return (res.status === 204 ? undefined : await res.json().catch(() => undefined)) as T;
}

const USERS = "/user_management/users";
const INVITATIONS = "/user_management/invitations";

// Runs a test and then clears up after it, in three tries. Something left in
// staging fails the test, but never hides what the test itself found.
async function andClearUp(run: () => Promise<void>, clearUp: () => Promise<void>): Promise<void> {
  const inThreeTries = async () => {
    for (let left = 2; ; left--) {
      try {
        return await clearUp();
      } catch (err) {
        if (left === 0) throw new Error("The test left something in staging", { cause: err });
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    }
  };
  try {
    await run();
  } catch (err) {
    await inThreeTries().catch((left: unknown) => console.error(left));
    throw err;
  }
  await inThreeTries();
}

async function usersWith(email: string): Promise<string[]> {
  const { data } = await askWorkos<{ data: { id: string }[] }>("GET", `${USERS}?email=${encodeURIComponent(email)}`);
  return data.map(({ id }) => id);
}

async function deleteUsers(email: string): Promise<void> {
  for (const id of await usersWith(email)) await askWorkos("DELETE", `${USERS}/${id}`);
}

// Runs a test with accounts of its own in the staging environment, for one that
// fills in AuthKit's form: a failed test's report shows what was typed, and
// anyone can download it. Then deletes them.
export type Account = { email: string; password: string };
const ownAccount = (): Account => ({ email: `e2e-form-${crypto.randomUUID()}@example.org`, password: `${crypto.randomUUID()}-Aa1!` });

async function withAccount(account: { email: string; password?: string; email_verified?: true }, run: () => Promise<void>): Promise<void> {
  await askWorkos("POST", USERS, account);
  await andClearUp(run, () => deleteUsers(account.email));
}

export async function withOwnAccount(run: (account: Account) => Promise<void>): Promise<void> {
  const account = ownAccount();
  await withAccount({ ...account, email_verified: true }, () => run(account));
}

// The same for the account of a Member as the app adds it, with an email
// address and nothing else (convex/lib/workosUsers.ts): only a code by email
// lets them in.
export async function withMembersAccount(run: (account: { email: string }) => Promise<void>): Promise<void> {
  const { email } = ownAccount();
  await withAccount({ email }, () => run({ email }));
}

// The same for someone who never signed in, and whose address is not proven:
// added as the app adds a Member's, or invited by WorkOS itself. Those have no
// password. These do, for a test that signs in with one.
export async function withNewcomer(how: "added" | "invited", run: (account: Account) => Promise<void>): Promise<void> {
  const account = ownAccount();
  const { email, password } = account;
  if (how === "added") return await withAccount(account, () => run(account));
  const invitation = await askWorkos<{ id: string }>("POST", INVITATIONS, { email });
  await andClearUp(
    async () => {
      for (const id of await usersWith(email)) await askWorkos("PUT", `${USERS}/${id}`, { password });
      await run(account);
    },
    async () => {
      // One that was used is no longer pending, and cannot be taken back.
      const { state } = await askWorkos<{ state: string }>("GET", `${INVITATIONS}/${invitation.id}`);
      if (state === "pending") await askWorkos("POST", `${INVITATIONS}/${invitation.id}/revoke`);
      await deleteUsers(email);
    },
  );
}

// The code AuthKit emailed to an address, to have it proven or to sign in with.
// WorkOS drops every email to example.org, and tells of each code it made for
// one. A code works once, so each is given once.
//
// All pull requests share the environment, so its last minutes may fill more than
// one page. WorkOS gives the oldest first, and takes `after` without range_start.
type CodeEvent = { data: { id: string; email: string } };
type CodeEvents = { data: CodeEvent[]; list_metadata: { after: string | null } };
async function codeEvents(to: string, from: string): Promise<CodeEvent[]> {
  const all: CodeEvent[] = [];
  for (let where = `range_start=${from}`; ; ) {
    const { data, list_metadata } = await askWorkos<CodeEvents>("GET", `/events?limit=100&events=${to}.created&${where}`);
    all.push(...data);
    if (!list_metadata.after || data.length === 0) return all;
    where = `after=${list_metadata.after}`;
  }
}

const given = new Set<string>();
export async function emailedCode(email: string, to: "email_verification" | "magic_auth"): Promise<string> {
  const from = new Date(Date.now() - 10 * 60_000).toISOString();
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const newest = (await codeEvents(to, from)).filter(({ data }) => data.email === email && !given.has(data.id)).at(-1);
    if (newest) {
      given.add(newest.data.id);
      return (await askWorkos<{ code: string }>("GET", `/user_management/${to}/${newest.data.id}`)).code;
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error(`AuthKit emailed no code (${to}) within 30 seconds`);
}

// Null while staging lets people sign in with a code by email (Magic Auth), and
// WorkOS's words when that is off. Any other reason to refuse one is an error, or
// it would pass for "off".
export async function askForCode(): Promise<string | null> {
  let refusal: string | null = null;
  await withMembersAccount(async (account) => {
    const res = await callWorkos("POST", "/user_management/magic_auth", account);
    if (res.ok) return;
    // Only a made-up address was asked about, so these words can be shown.
    refusal = (await res.text()).replaceAll(account.email, "…").slice(0, 500);
    const isOff = res.status === 400 && /magic.?auth/i.test(refusal) && /disabled|not (enabled|allowed|available)/i.test(refusal);
    if (!isOff) throw new Error(`WorkOS answered ${res.status} to a request for a code to sign in with: ${refusal}`);
  });
  return refusal;
}
let asked: Promise<string | null> | null = null;
export const codeRefusal = () => (asked ??= askForCode());

// Signs in without the AuthKit pages: trades the test account's password for
// a session through the WorkOS API, then hands the app the refresh token the
// way AuthKit's devMode stores it. The app then refreshes it as for any
// returning Member.
export async function signInAs(page: Page, email: string): Promise<void> {
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error("Signing in needs E2E_PASSWORD");
  const { refresh_token: refreshToken } = await askWorkos<{ refresh_token: string }>("POST", "/user_management/authenticate", {
    grant_type: "password",
    client_id: workosClientId(),
    client_secret: process.env.WORKOS_API_KEY,
    email,
    password,
  });
  await page.goto("/");
  await page.evaluate(
    ([key, token]) => window.localStorage.setItem(key, token),
    [`workos:refresh-token:${workosClientId()}`, refreshToken] as const,
  );
  await page.reload();
}
