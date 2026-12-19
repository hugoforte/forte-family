// Made-up Members for preview deployments and end-to-end tests. The test
// accounts are WorkOS users that scripts/e2e/ensure-test-accounts.mjs keeps in
// the staging WorkOS environment; the stranger has no Member on purpose.
// example.org, not example.com: WorkOS staging binds example.com to a test
// SSO connection, which refuses password sign-in.
export const TEST_ACCOUNTS = {
  parent: { name: "Pat Example", email: "e2e-parent@example.org" },
  child: { name: "Sam Example", email: "e2e-child@example.org" },
  stranger: { name: "Stranger", email: "e2e-stranger@example.org" },
} as const;

export const DEMO_FAMILY_NAME = "The Example Family";

export const DEMO_MEMBERS = [
  { ...TEST_ACCOUNTS.parent, role: "parent" },
  { name: "Alex Example", email: "alex@example.org", role: "parent" },
  { ...TEST_ACCOUNTS.child, role: "child" },
  { name: "Robin Example", email: "robin@example.org", role: "child" },
] as const;
