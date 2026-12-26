import type { ObservationKind } from "./lib/observationRules";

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

// Made-up Observations: for each Member, a kind and its newest value, with how
// far each older one, three days apart, moves from it. No one's real health.
type DemoSeries = { kind: ObservationKind; value: number; second?: number; drift: number };
const DEMO_SERIES: Record<(typeof DEMO_MEMBERS)[number]["email"], DemoSeries[]> = {
  "e2e-parent@example.org": [
    { kind: "weight", value: 70, drift: 0.1 },
    { kind: "bloodPressure", value: 120, second: 80, drift: 0 },
    { kind: "pulse", value: 60, drift: 1 },
  ],
  "alex@example.org": [
    { kind: "weight", value: 80, drift: 0.2 },
    { kind: "bodyFat", value: 20, drift: 0.1 },
    { kind: "sleep", value: 450, drift: 5 },
  ],
  "e2e-child@example.org": [
    { kind: "height", value: 150, drift: -0.05 },
    { kind: "weight", value: 40, drift: -0.05 },
  ],
  "robin@example.org": [
    { kind: "height", value: 130, drift: -0.05 },
    { kind: "sleep", value: 600, drift: -5 },
  ],
};
const DEMO_POINTS = 10;
const THREE_DAYS = 3 * 24 * 60 * 60 * 1000;

export function demoObservations(email: (typeof DEMO_MEMBERS)[number]["email"], now: number) {
  return DEMO_SERIES[email].flatMap(({ kind, value, second, drift }) =>
    Array.from({ length: DEMO_POINTS }, (_, i) => ({ kind, at: now - i * THREE_DAYS, value: value + i * drift, second })),
  );
}
