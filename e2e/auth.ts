import type { Page } from "@playwright/test";

// The AuthKit application the deployment under test signs in to: the one
// the previews and dev use. From .env.local locally, a repo variable in CI.
export function workosClientId(): string {
  const id = process.env.VITE_WORKOS_CLIENT_ID;
  if (!id) throw new Error("Signing in needs VITE_WORKOS_CLIENT_ID (.env.local, or the repo variable in CI)");
  return id;
}

// Runs a test with an account of its own in the staging environment, for one
// that fills in AuthKit's form: a failed test's report shows what was typed, and
// anyone can download it. Then deletes the account.
export async function withOwnAccount(run: (account: { email: string; password: string }) => Promise<void>): Promise<void> {
  const apiKey = process.env.WORKOS_API_KEY;
  if (!apiKey) throw new Error("An account of its own needs WORKOS_API_KEY");
  const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };
  const users = "https://api.workos.com/user_management/users";
  const account = { email: `e2e-form-${crypto.randomUUID()}@example.org`, password: `${crypto.randomUUID()}-Aa1!` };
  const made = await fetch(users, { method: "POST", headers, body: JSON.stringify({ ...account, email_verified: true }) });
  if (!made.ok) throw new Error(`WorkOS made no account for the test: ${made.status}`);
  const { id } = (await made.json()) as { id: string };
  try {
    await run(account);
  } finally {
    const gone = await fetch(`${users}/${id}`, { method: "DELETE", headers });
    if (!gone.ok) console.error(`The test's account ${id} is still in staging: WorkOS answered ${gone.status}`);
  }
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
