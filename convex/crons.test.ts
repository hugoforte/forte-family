import { afterEach, describe, expect, it, vi } from "vitest";

const timers = async () => {
  vi.resetModules();
  const { default: crons } = await import("./crons");
  return Object.keys((crons as unknown as { crons: object }).crons);
};

describe("the timers", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([undefined, "", "false", "True", "true "])("run where ALLOW_DEMO_SEED is %j", async (value) => {
    vi.stubEnv("ALLOW_DEMO_SEED", value);
    expect(await timers()).toEqual(["poll Connections", "mend Reminders of Doses", "look for Tasks that are due", "forget deleted Notes"]);
  });

  it("do not run where made-up data is allowed, so that a preview uses nothing of the quota while nobody looks at it", async () => {
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    expect(await timers()).toEqual([]);
  });
});
