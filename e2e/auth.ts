import type { Page } from "@playwright/test";

// The AuthKit application the deployment under test signs in to: the one
// the previews and dev use. From .env.local locally, a repo variable in CI.
export function workosClientId(): string {
  const id = process.env.VITE_WORKOS_CLIENT_ID;
  if (!id) throw new Error("Signing in needs VITE_WORKOS_CLIENT_ID (.env.local, or the repo variable in CI)");
  return id;
}

// Asks WorkOS's staging environment. An error never holds WorkOS's own words,
// which may repeat what was asked.
async function askWorkos<T>(method: "GET" | "POST" | "DELETE", path: string, body?: object): Promise<T> {
  const apiKey = process.env.WORKOS_API_KEY;
  if (!apiKey) throw new Error("An account of its own needs WORKOS_API_KEY");
  const res = await fetch(`https://api.workos.com${path}`, {
    method,
    headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
    body: body && JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`WorkOS answered ${res.status} to a ${method} of ${path.split("?")[0]}`);
  return (res.status === 204 ? undefined : await res.json().catch(() => undefined)) as T;
}

const USERS = "/user_management/users";
const INVITATIONS = "/user_management/invitations";
const ownAddress = () => `e2e-form-${crypto.randomUUID()}@example.org`;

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

async function deleteUsers(email: string): Promise<void> {
  const { data } = await askWorkos<{ data: { id: string }[] }>("GET", `${USERS}?email=${encodeURIComponent(email)}`);
  for (const { id } of data) await askWorkos("DELETE", `${USERS}/${id}`);
}

// Runs a test with an account of its own in the staging environment, for one
// that fills in AuthKit's form: a failed test's report shows what was typed, and
// anyone can download it. Then deletes the account.
export async function withOwnAccount(run: (account: { email: string; password: string }) => Promise<void>): Promise<void> {
  const account = { email: ownAddress(), password: `${crypto.randomUUID()}-Aa1!` };
  await askWorkos("POST", USERS, { ...account, email_verified: true });
  await andClearUp(
    () => run(account),
    () => deleteUsers(account.email),
  );
}

// The same for someone who never signed in and has no password: made as the
// app makes the account of a Member a Parent adds (convex/lib/workosUsers.ts),
// with the address only, or by an invitation of WorkOS's own.
export async function withNewcomer(how: "added" | "invited", run: (email: string) => Promise<void>): Promise<void> {
  const email = ownAddress();
  const { id } = await askWorkos<{ id: string }>("POST", how === "added" ? USERS : INVITATIONS, { email });
  await andClearUp(
    () => run(email),
    async () => {
      // One that was used is no longer pending, and cannot be taken back.
      if (how === "invited") {
        const { state } = await askWorkos<{ state: string }>("GET", `${INVITATIONS}/${id}`);
        if (state === "pending") await askWorkos("POST", `${INVITATIONS}/${id}/revoke`);
      }
      await deleteUsers(email);
    },
  );
}

// The codes AuthKit emailed to an address, oldest first. WorkOS drops every
// email to example.org, and tells of each code it made for one.
type Code = { id: string; kind: "magic_auth" | "email_verification" };
async function codesFor(email: string): Promise<Code[]> {
  const from = new Date(Date.now() - 10 * 60_000).toISOString();
  const { data } = await askWorkos<{ data: { data: { id: string; email: string; object: Code["kind"] } }[] }>(
    "GET",
    `/events?limit=100&range_start=${from}&events=magic_auth.created,email_verification.created`,
  );
  return data.filter((event) => event.data.email === email).map((event) => ({ id: event.data.id, kind: event.data.object }));
}

// Reads the emailed codes of one address, each once.
export function mailbox(email: string): { nextCode: () => Promise<string> } {
  const seen = new Set<string>();
  return {
    nextCode: async () => {
      const until = Date.now() + 30_000;
      while (Date.now() < until) {
        const fresh = (await codesFor(email)).filter(({ id }) => !seen.has(id));
        const newest = fresh.at(-1);
        if (newest) {
          fresh.forEach(({ id }) => seen.add(id));
          return (await askWorkos<{ code: string }>("GET", `/user_management/${newest.kind}/${newest.id}`)).code;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
      throw new Error("AuthKit emailed no new code within 30 seconds");
    },
  };
}

// Signs in without the AuthKit pages: trades the test account's password for
// a session through the WorkOS API, then hands the app the refresh token the
// way AuthKit's devMode stores it. The app then refreshes it as for any
// returning Member.
export async function signInAs(page: Page, email: string): Promise<void> {
  const apiKey = process.env.WORKOS_API_KEY;
  const password = process.env.E2E_PASSWORD;
  if (!apiKey || !password) throw new Error("Signing in needs WORKOS_API_KEY and E2E_PASSWORD");
  const clientId = workosClientId();

  const res = await fetch("https://api.workos.com/user_management/authenticate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "password", client_id: clientId, client_secret: apiKey, email, password }),
  });
  if (!res.ok) throw new Error(`WorkOS password sign-in for ${email} failed: ${res.status} ${await res.text()}`);
  const { refresh_token: refreshToken } = (await res.json()) as { refresh_token: string };

  await page.goto("/");
  await page.evaluate(
    ([key, token]) => window.localStorage.setItem(key, token),
    [`workos:refresh-token:${clientId}`, refreshToken] as const,
  );
  await page.reload();
}
