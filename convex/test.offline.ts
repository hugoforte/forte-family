// Loaded before every backend test (vitest.config.ts): no test reaches an
// outside service, WorkOS above all. A test that expects a call fakes fetch
// itself.
const realFetch = globalThis.fetch;

globalThis.fetch = async () => {
  throw new Error("A backend test tried to reach the network: fake fetch in the test");
};

// For a test with a server of its own, on this machine and no other.
export const fetchOnThisMachine = async (address: string, init?: RequestInit): Promise<Response> => {
  if (new URL(address).hostname !== "127.0.0.1") throw new Error("A backend test tried to leave this machine");
  return await realFetch(address, init);
};
