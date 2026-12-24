// Loaded before every backend test (vitest.config.ts): no test reaches an
// outside service, WorkOS above all. A test that expects a call fakes fetch
// itself.
globalThis.fetch = async () => {
  throw new Error("A backend test tried to reach the network: fake fetch in the test");
};
