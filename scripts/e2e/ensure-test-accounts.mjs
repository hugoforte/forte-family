#!/usr/bin/env node
// Makes sure the end-to-end test accounts exist in the WorkOS environment the
// previews use, each with a verified email address and the password in
// E2E_PASSWORD. Safe to run on every CI run: it creates what is missing and
// resets the password of what exists. Then it deletes the accounts that tests
// made for themselves in runs that were stopped (leftovers.mjs).
//
// Needs WORKOS_API_KEY (the staging environment's key), VITE_WORKOS_CLIENT_ID
// (the application the previews sign in to) and E2E_PASSWORD. It stops when the
// key is of any other environment (staging.mjs).
import { readFileSync } from "node:fs";
import { leftovers } from "./leftovers.mjs";
import { checkEnvironment, testKey } from "./staging.mjs";

const apiKey = testKey(process.env.WORKOS_API_KEY);
const clientId = process.env.VITE_WORKOS_CLIENT_ID;
const password = process.env.E2E_PASSWORD;
if (!clientId) throw new Error("Missing VITE_WORKOS_CLIENT_ID");
if (!password) throw new Error("Missing E2E_PASSWORD");

// The accounts live in convex/seedData.ts, which the preview seed also reads.
const seedData = readFileSync(new URL("../../convex/seedData.ts", import.meta.url), "utf8");
const accounts = [...seedData.matchAll(/\{ name: "([^"]+)", email: "(e2e-[^"]+)" \}/g)].map((m) => ({
  name: m[1],
  email: m[2],
}));
if (accounts.length !== 3) throw new Error(`Expected 3 test accounts in convex/seedData.ts, found ${accounts.length}`);

const headers = { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" };

async function workos(method, path, body) {
  const res = await fetch(`https://api.workos.com${path}`, { method, headers, body: body && JSON.stringify(body) });
  if (!res.ok) throw new Error(`${method} ${path} failed: ${res.status} ${await res.text()}`);
  return res.json();
}

const findUser = async (email) =>
  (await workos("GET", `/user_management/users?email=${encodeURIComponent(email)}`)).data[0];

for (const { name, email } of accounts) {
  let existing = await findUser(email);
  if (!existing) {
    try {
      await workos("POST", "/user_management/users", { email, password, email_verified: true, first_name: name });
      console.log(`Created ${email}`);
      continue;
    } catch (err) {
      // Both e2e jobs run this at once; the other may have just created it.
      existing = await findUser(email);
      if (!existing) throw err;
    }
  }
  await workos("PUT", `/user_management/users/${existing.id}`, { password, email_verified: true });
  console.log(`Updated ${email}`);
}

async function all(path) {
  const found = [];
  let after;
  do {
    const page = await workos("GET", `${path}?limit=100${after ? `&after=${after}` : ""}`);
    found.push(...page.data);
    after = page.list_metadata?.after;
  } while (after);
  return found;
}

// With the last of the accounts, which the tests sign in with the least: WorkOS
// limits how often one address may.
await checkEnvironment({ key: apiKey, clientId, email: accounts[accounts.length - 1].email, password });

// What a stopped run left behind. The tests do not need it gone, and the other
// job may just have cleared it, so a failure here stops nothing.
try {
  const invitations = leftovers(await all("/user_management/invitations"), Date.now()).filter(({ state }) => state === "pending");
  for (const { id } of invitations) await workos("POST", `/user_management/invitations/${id}/revoke`);
  const users = leftovers(await all("/user_management/users"), Date.now());
  for (const { id } of users) {
    const res = await fetch(`https://api.workos.com/user_management/users/${id}`, { method: "DELETE", headers });
    if (!res.ok && res.status !== 404) throw new Error(`Deleting ${id} failed: ${res.status}`);
  }
  console.log(`Cleared ${users.length} accounts and ${invitations.length} invitations of stopped runs`);
} catch (err) {
  console.log(`::warning::Could not clear what stopped runs left in staging: ${err instanceof Error ? err.message.split("\n")[0] : err}`);
}
