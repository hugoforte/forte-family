// @ts-check
// The end-to-end tests make and delete accounts with the WorkOS key they are
// given. So it has to be the staging environment's, and never one where real
// people sign in.

/**
 * The key, if it is one of a WorkOS test environment. It is not repeated in an
 * error, which anyone can read in the log of a run.
 * @param {string | undefined} key
 */
export function testKey(key) {
  if (!key) throw new Error("Missing WORKOS_API_KEY (the staging environment's)");
  if (!key.startsWith("sk_test_")) throw new Error("WORKOS_API_KEY is not the key of a WorkOS test environment (sk_test_…), so WorkOS was asked nothing");
  return key;
}

/**
 * Stops unless the key is of the environment that the previews sign in to:
 * WorkOS signs an account in only with the key and the application of one
 * environment.
 * @param {{ key: string, clientId: string, email: string, password: string }} account
 */
export async function checkEnvironment({ key, clientId, email, password }) {
  const res = await fetch("https://api.workos.com/user_management/authenticate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ grant_type: "password", client_id: clientId, client_secret: key, email, password }),
  });
  if (!res.ok) throw new Error(`The environment of WORKOS_API_KEY is not the environment of the previews (VITE_WORKOS_CLIENT_ID), or a test account cannot sign in there: WorkOS answered ${res.status}. Nothing was cleared.`);
}
