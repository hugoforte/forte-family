import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT, type JWK } from "jose";
import { api } from "./_generated/api";
import authConfig from "./auth.config";
import { familyWithParentAndChild, newTest } from "./test.setup";

const DOMAIN = "example-family.authkit.app";
const SITE = "https://example-family.convex.site";
const RESOURCE = `${SITE}/mcp`;
const METADATA = `${SITE}/.well-known/oauth-protected-resource/mcp`;

let privateKey: CryptoKey;
let jwk: JWK;

beforeAll(async () => {
  const pair = await generateKeyPair("RS256");
  privateKey = pair.privateKey;
  jwk = { ...(await exportJWK(pair.publicKey)), kid: "k1", alg: "RS256" };
});

beforeEach(() => {
  vi.stubEnv("WORKOS_AUTHKIT_DOMAIN", DOMAIN);
  vi.stubEnv("CONVEX_SITE_URL", SITE);
  vi.stubGlobal("fetch", async (url: string | URL) => {
    if (String(url) === `https://${DOMAIN}/oauth2/jwks`) return Response.json({ keys: [jwk] });
    throw new Error(`Unexpected fetch of ${String(url)}`);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function tokenFor(sub: string) {
  return await new SignJWT({ sub, sid: "consent_1" })
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(`https://${DOMAIN}`)
    .setAudience(RESOURCE)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

async function rpc(t: ReturnType<typeof newTest>, token: string | null, body: unknown) {
  return await t.fetch("/mcp", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body),
  });
}

async function callTool(t: ReturnType<typeof newTest>, sub: string, name: string) {
  const res = await rpc(t, await tokenFor(sub), { jsonrpc: "2.0", id: 1, method: "tools/call", params: { name } });
  expect(res.status).toBe(200);
  return ((await res.json()) as { result: { structuredContent: unknown } }).result.structuredContent;
}

describe("the MCP endpoint", () => {
  it("asks an outside AI client to sign in, and says where", async () => {
    const t = newTest();
    const res = await rpc(t, null, { jsonrpc: "2.0", id: 1, method: "initialize" });
    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe(`Bearer resource_metadata="${METADATA}"`);
    const meta = await t.fetch("/.well-known/oauth-protected-resource/mcp");
    expect(await meta.json()).toEqual({
      resource: RESOURCE,
      authorization_servers: [`https://${DOMAIN}`],
      bearer_methods_supported: ["header"],
    });
  });

  it("refuses a token it cannot verify, and one of someone not in the Family", async () => {
    const t = newTest();
    await familyWithParentAndChild(t);
    const forged = await rpc(t, "not-a-token", { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(forged.status).toBe(401);
    expect(forged.headers.get("WWW-Authenticate")).toBe(
      `Bearer error="invalid_token", error_description="Sign in again", resource_metadata="${METADATA}"`,
    );
    const stranger = await rpc(t, await tokenFor("user_stranger"), { jsonrpc: "2.0", id: 1, method: "ping" });
    expect(stranger.status).toBe(403);
  });

  it("is off where MCP sign-in is not set up", async () => {
    vi.stubEnv("WORKOS_AUTHKIT_DOMAIN", "");
    const t = newTest();
    expect((await rpc(t, null, { jsonrpc: "2.0", id: 1, method: "ping" })).status).toBe(404);
    expect((await t.fetch("/.well-known/oauth-protected-resource/mcp")).status).toBe(404);
  });

  it("serves only POST", async () => {
    const t = newTest();
    const res = await t.fetch("/mcp", { method: "GET" });
    expect(res.status).toBe(405);
    expect(res.headers.get("Allow")).toBe("POST");
  });

  it("tells the Agent whose Agent it is and its Access in every Area", async () => {
    const t = newTest();
    const { asParent, childId } = await familyWithParentAndChild(t);
    await asParent.mutation(api.access.set, { subject: { kind: "agent", memberId: childId }, area: "health", level: "act" });
    await asParent.mutation(api.access.set, { subject: { kind: "member", memberId: childId }, area: "health", level: "see" });
    const me = (await callTool(t, "user_child", "who_am_i")) as { access: Record<string, string> };
    expect(me).toMatchObject({ actingFor: "Sam's Agent", member: { name: "Sam", role: "child" } });
    expect(me.access.Health).toBe("See");
    expect(me.access.Calendar).toBe("Off");
  });

  it("lists the Members without their email addresses", async () => {
    const t = newTest();
    await familyWithParentAndChild(t);
    expect(await callTool(t, "user_child", "list_members")).toEqual([
      { name: "Pat", role: "parent" },
      { name: "Sam", role: "child" },
    ]);
  });

  it("shows the Agent its own Proposals, not its Member's", async () => {
    const t = newTest();
    const { childId } = await familyWithParentAndChild(t);
    await t.run(async (ctx) => {
      for (const proposerKind of ["member", "agent"] as const) {
        await ctx.db.insert("proposals", {
          area: "notes",
          kind: "test.renameFamily",
          args: "{}",
          summary: `By the ${proposerKind}`,
          proposerKind,
          proposerId: childId,
          proposerName: "Sam",
          status: "pending",
        });
      }
    });
    expect(await callTool(t, "user_child", "my_proposals")).toEqual([
      expect.objectContaining({ summary: "By the agent", area: "Notes", status: "Waiting for a Parent" }),
    ]);
  });
});

describe("auth.config", () => {
  it("accepts only the app's session tokens, so an MCP token reaches no other function", () => {
    expect(authConfig.providers.map((p) => ("issuer" in p ? p.issuer : undefined))).toEqual([
      "https://api.workos.com/",
      expect.stringMatching(/^https:\/\/api\.workos\.com\/user_management\//),
    ]);
  });
});
