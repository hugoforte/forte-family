import { setTimeout as wait } from "node:timers/promises";
import { test, type Page } from "@playwright/test";

// The AuthKit application the deployment under test signs in to: the one
// the previews and dev use. From .env.local locally, a repo variable in CI.
function workosClientId(): string {
  const id = process.env.VITE_WORKOS_CLIENT_ID;
  if (!id) throw new Error("Signing in needs VITE_WORKOS_CLIENT_ID (.env.local, or the repo variable in CI)");
  return id;
}

const AGAIN_MS = 10_000;
const MOST_WAITS = 9;

// WorkOS takes 10 sign-ins a minute for one address, and all jobs of all pull
// requests sign in the same three. A refused one waits for its turn, and its test
// gets that much more time.
async function askWorkos(body: object): Promise<Response> {
  for (let waits = 0; ; waits++) {
    const res = await fetch("https://api.workos.com/user_management/authenticate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.status !== 429 || waits === MOST_WAITS) return res;
    test.info().setTimeout(test.info().timeout + AGAIN_MS);
    await wait(AGAIN_MS);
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

  const res = await askWorkos({ grant_type: "password", client_id: clientId, client_secret: apiKey, email, password });
  if (!res.ok) throw new Error(`WorkOS password sign-in for ${email} failed: ${res.status} ${await res.text()}`);
  const { refresh_token: refreshToken } = (await res.json()) as { refresh_token: string };

  await page.goto("/");
  await page.evaluate(
    ([key, token]) => window.localStorage.setItem(key, token),
    [`workos:refresh-token:${clientId}`, refreshToken] as const,
  );
  await page.reload();
}
