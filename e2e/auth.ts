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
async function askWorkos<T>(method: "GET" | "POST" | "PUT" | "DELETE", path: string, body?: object): Promise<T> {
  const apiKey = process.env.WORKOS_API_KEY;
  if (!apiKey) throw new Error("Signing in needs WORKOS_API_KEY (the staging environment's)");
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

export async function withOwnAccount(run: (account: Account) => Promise<void>): Promise<void> {
  const account = ownAccount();
  await askWorkos("POST", USERS, { ...account, email_verified: true });
  await andClearUp(
    () => run(account),
    () => deleteUsers(account.email),
  );
}

// The same for someone who never signed in, and whose address is not proven:
// added as the app adds the account of a Member (convex/lib/workosUsers.ts), or
// invited by WorkOS itself. Those have no password. These do, because staging
// offers nothing else to sign in with.
export async function withNewcomer(how: "added" | "invited", run: (account: Account) => Promise<void>): Promise<void> {
  const account = ownAccount();
  const { email, password } = account;
  if (how === "added") {
    await askWorkos("POST", USERS, account);
    return await andClearUp(
      () => run(account),
      () => deleteUsers(email),
    );
  }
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

// The code AuthKit emailed to an address to have it proven. WorkOS drops every
// email to example.org, and tells of each code it made for one.
export async function emailedCode(email: string): Promise<string> {
  const from = new Date(Date.now() - 10 * 60_000).toISOString();
  const until = Date.now() + 30_000;
  while (Date.now() < until) {
    const { data } = await askWorkos<{ data: { data: { id: string; email: string } }[] }>("GET", `/events?limit=100&range_start=${from}&events=email_verification.created`);
    const newest = data.filter((event) => event.data.email === email).at(-1);
    if (newest) return (await askWorkos<{ code: string }>("GET", `/user_management/email_verification/${newest.data.id}`)).code;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("AuthKit emailed no code within 30 seconds");
}

type Grant = { grant_type: string; email: string; password?: string; code?: string };

// A session without the AuthKit pages, through the WorkOS API.
async function trade(grant: Grant): Promise<string> {
  const { refresh_token: refreshToken } = await askWorkos<{ refresh_token: string }>("POST", "/user_management/authenticate", {
    client_id: workosClientId(),
    client_secret: process.env.WORKOS_API_KEY,
    ...grant,
  });
  return refreshToken;
}

// Hands the app a refresh token the way AuthKit's devMode stores it. The app
// then refreshes it as for any returning Member.
async function giveSession(page: Page, refreshToken: string): Promise<void> {
  await page.goto("/");
  await page.evaluate(
    ([key, token]) => window.localStorage.setItem(key, token),
    [`workos:refresh-token:${workosClientId()}`, refreshToken] as const,
  );
  await page.reload();
}

// Signs a test account in with its password.
export async function signInAs(page: Page, email: string): Promise<void> {
  const password = process.env.E2E_PASSWORD;
  if (!password) throw new Error("Signing in needs E2E_PASSWORD");
  await giveSession(page, await trade({ grant_type: "password", email, password }));
}

// Signs someone in with a code by email, the one way production has.
export async function signInWithCode(page: Page, email: string): Promise<void> {
  const { code } = await askWorkos<{ code: string }>("POST", "/user_management/magic_auth", { email });
  await giveSession(page, await trade({ grant_type: "urn:workos:oauth:grant-type:magic-auth:code", email, code }));
}
