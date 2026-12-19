#!/usr/bin/env node
// Makes sure the end-to-end test accounts exist in the WorkOS environment the
// previews use, each with a verified email address and the password in
// E2E_PASSWORD. Safe to run on every CI run: it creates what is missing and
// resets the password of what exists.
//
// Needs WORKOS_API_KEY (the staging environment's key) and E2E_PASSWORD.
import { readFileSync } from "node:fs";

const apiKey = process.env.WORKOS_API_KEY;
const password = process.env.E2E_PASSWORD;
if (!apiKey) throw new Error("Missing WORKOS_API_KEY");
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
