import type { Page } from "@playwright/test";

// The staging AuthKit application the previews sign in to. Public: every
// page load ships it.
export const WORKOS_CLIENT_ID = process.env.VITE_WORKOS_CLIENT_ID ?? "client_01MA7GDHD658AC34TYAETX32Q3";

// Signs in without the AuthKit pages: trades the test account's password for
// a session through the WorkOS API, then hands the app the refresh token the
// way AuthKit's devMode stores it. The app then refreshes it as for any
// returning Member.
export async function signInAs(page: Page, email: string): Promise<void> {
  const apiKey = process.env.WORKOS_API_KEY;
  const password = process.env.E2E_PASSWORD;
  if (!apiKey || !password) throw new Error("Signing in needs WORKOS_API_KEY and E2E_PASSWORD");

  const res = await fetch("https://api.workos.com/user_management/authenticate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "password", client_id: WORKOS_CLIENT_ID, client_secret: apiKey, email, password }),
  });
  if (!res.ok) throw new Error(`WorkOS password sign-in for ${email} failed: ${res.status} ${await res.text()}`);
  const { refresh_token: refreshToken } = (await res.json()) as { refresh_token: string };

  await page.goto("/");
  await page.evaluate(
    ([key, token]) => window.localStorage.setItem(key, token),
    [`workos:refresh-token:${WORKOS_CLIENT_ID}`, refreshToken] as const,
  );
  await page.reload();
}
