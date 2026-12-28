import { createMemoryRouter } from "react-router-dom";
import { afterEach, expect, it, vi } from "vitest";
import { fixRouterKey, leftBehind } from "./leftBehind";

afterEach(() => void vi.restoreAllMocks());

async function goTo(to: string, state?: unknown) {
  fixRouterKey("d0v38f3n");
  const router = createMemoryRouter([{ path: "*", element: null }]);
  await router.navigate(to, { state });
  expect(router.state.location.key).toBe("d0v38f3n");
  return router.state.location;
}

it("leaves out the random key of the router, which can hold any value by chance", async () => {
  const location = await goTo("/health/reports", { whose: "theo" });
  const entry = { usr: location.state, key: location.key, idx: 1 };
  expect(leftBehind(location, entry, [[entry, "", "/health/reports"]])).not.toMatch(/38/);
  expect(leftBehind(location, entry)).toMatch(/whose.*theo.*whose.*theo/);
});

it.each([
  ["the address", "/health/reports?value=38", undefined],
  ["what a page hands to the next one", "/health/reports", { typed: "38" }],
  ["the same, by the name of the router's key", "/health/reports", { key: "38" }],
])("finds a value in %s", async (_, to, state) => {
  const location = await goTo(to, state);
  expect(leftBehind(location)).toMatch(/38/);
  if (state) expect(leftBehind({ usr: location.state, key: location.key, idx: 1 })).toMatch(/38/);
});

it("finds a value in the title, the storage, a log and a key that is not the router's", () => {
  for (const found of ["Ferritin 38", { draft: "38" }, [["38"]], { key: "38" }]) expect(leftBehind(found)).toMatch(/38/);
});
