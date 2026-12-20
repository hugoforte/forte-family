import { afterEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import { familyWithParentAndChild, newTest } from "./test.setup";

describe("backups.record", () => {
  it("keeps the time of the newest Backup on the Family, by the deployment's clock", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    const before = Date.now();
    await t.mutation(internal.backups.record, {});
    const status = await asParent.query(api.backups.status, {});
    expect(status?.lastBackupAt).toBeGreaterThanOrEqual(before);
    expect(status?.lastBackupAt).toBeLessThanOrEqual(Date.now());
  });

  it("does nothing before the Family has started", async () => {
    const t = newTest();
    await t.mutation(internal.backups.record, {});
    expect(await t.run(async (ctx) => ctx.db.query("family").collect())).toEqual([]);
  });
});

describe("backups.status", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("tells Parents there is no Backup yet", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    expect(await asParent.query(api.backups.status, {})).toEqual({ lastBackupAt: null });
  });

  it("is for Parents only", async () => {
    const t = newTest();
    const { asChild, asStranger } = await familyWithParentAndChild(t);
    await expect(asChild.query(api.backups.status, {})).rejects.toThrow("Only a Parent");
    await expect(asStranger.query(api.backups.status, {})).rejects.toThrow("not a Member");
  });

  it("says nothing on a dev or preview deployment, which is not backed up", async () => {
    const t = newTest();
    const { asParent } = await familyWithParentAndChild(t);
    vi.stubEnv("ALLOW_DEMO_SEED", "true");
    expect(await asParent.query(api.backups.status, {})).toBeNull();
  });
});
