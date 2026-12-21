import { afterEach, describe, expect, it, vi } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { AgentTokenError, AuthkitUnavailableError, authkitKeys, forgetAuthkitKeys, verifyAgentToken } from "./agentToken";

const domain = "example-family.authkit.app";
const issuer = `https://${domain}`;
const audience = "https://example-family.convex.site/mcp";
const jwksUrl = `https://${domain}/oauth2/jwks`;

async function keys(kid = "k1") {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: "RS256" };
  return { privateKey, jwk, jwks: createLocalJWKSet({ keys: [jwk] }) };
}

async function sign(
  privateKey: CryptoKey,
  claims: JWTPayload,
  opts: { exp?: string; iss?: string; aud?: string; kid?: string } = {},
) {
  return await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: opts.kid ?? "k1" })
    .setIssuer(opts.iss ?? issuer)
    .setAudience(opts.aud ?? audience)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "5m")
    .sign(privateKey);
}

afterEach(() => {
  vi.unstubAllGlobals();
  forgetAuthkitKeys();
});

describe("verifyAgentToken", () => {
  it("gives the WorkOS user a valid MCP token was issued to", async () => {
    const { privateKey, jwks } = await keys();
    const token = await sign(privateKey, { sub: "user_parent", sid: "consent_1" });
    expect(await verifyAgentToken(token, { issuer, audience, keys: jwks })).toEqual({ workosUserId: "user_parent" });
  });

  it("refuses an expired token, another audience, another issuer and another key", async () => {
    const { privateKey, jwks } = await keys();
    const other = await keys();
    const bad = [
      await sign(privateKey, { sub: "user_parent" }, { exp: "-1m" }),
      await sign(privateKey, { sub: "user_parent" }, { aud: "https://elsewhere.example/mcp" }),
      await sign(privateKey, { sub: "user_parent" }, { iss: "https://api.workos.com/" }),
      await sign(other.privateKey, { sub: "user_parent" }),
      "not-a-token",
    ];
    for (const token of bad) {
      await expect(verifyAgentToken(token, { issuer, audience, keys: jwks })).rejects.toBeInstanceOf(AgentTokenError);
    }
  });

  it("refuses a token that never expires", async () => {
    const { privateKey, jwks } = await keys();
    const forever = await new SignJWT({ sub: "user_parent" })
      .setProtectedHeader({ alg: "RS256", kid: "k1" })
      .setIssuer(issuer)
      .setAudience(audience)
      .sign(privateKey);
    await expect(verifyAgentToken(forever, { issuer, audience, keys: jwks })).rejects.toBeInstanceOf(AgentTokenError);
  });

  it("refuses a token issued to an AI agent rather than a person, and one with no subject", async () => {
    const { privateKey, jwks } = await keys();
    await expect(
      verifyAgentToken(await sign(privateKey, { sub: "user_parent", sub_profile: "ai_agent" }), { issuer, audience, keys: jwks }),
    ).rejects.toThrow("not issued to a person");
    await expect(verifyAgentToken(await sign(privateKey, {}), { issuer, audience, keys: jwks })).rejects.toBeInstanceOf(
      AgentTokenError,
    );
  });

  it("lets a failure to read AuthKit's keys surface, rather than calling the token invalid", async () => {
    const { privateKey } = await keys();
    const token = await sign(privateKey, { sub: "user_parent" });
    const unreachable = async () => {
      throw new AuthkitUnavailableError("AuthKit's keys answered 503");
    };
    await expect(verifyAgentToken(token, { issuer, audience, keys: unreachable })).rejects.toBeInstanceOf(
      AuthkitUnavailableError,
    );
  });
});

describe("authkitKeys", () => {
  it("reads AuthKit's keys once, and again when a token names a key it has not seen", async () => {
    const old = await keys("k1");
    const rotated = await keys("k2");
    let served = [old.jwk];
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(String(url));
      return Response.json({ keys: served });
    });
    const verify = async (privateKey: CryptoKey, kid: string) =>
      verifyAgentToken(await sign(privateKey, { sub: "u" }, { kid }), { issuer, audience, keys: authkitKeys(domain) });

    await verify(old.privateKey, "k1");
    await verify(old.privateKey, "k1");
    expect(fetched).toEqual([jwksUrl]);

    // AuthKit rotated its key: the kept set lacks the token's key. Within the
    // cooldown nothing is read again; after it, once.
    served = [old.jwk, rotated.jwk];
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      await expect(verify(rotated.privateKey, "k2")).rejects.toBeInstanceOf(AgentTokenError);
      expect(fetched).toEqual([jwksUrl]);
      vi.setSystemTime(Date.now() + 31_000);
      await verify(rotated.privateKey, "k2");
      expect(fetched).toEqual([jwksUrl, jwksUrl]);
      // A key AuthKit does not list stays refused, without reading again.
      await expect(verify((await keys("k3")).privateKey, "k3")).rejects.toBeInstanceOf(AgentTokenError);
      expect(fetched).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("asks AuthKit at most every 30 seconds while it is down", async () => {
    const good = await keys("k1");
    let up = true;
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(String(url));
      return up ? Response.json({ keys: [good.jwk] }) : new Response("down", { status: 503 });
    });
    const verify = async (kid: string) =>
      verifyAgentToken(await sign((await keys(kid)).privateKey, { sub: "u" }, { kid }), {
        issuer,
        audience,
        keys: authkitKeys(domain),
      });
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() });
    try {
      await verifyAgentToken(await sign(good.privateKey, { sub: "u" }), { issuer, audience, keys: authkitKeys(domain) });
      up = false;
      vi.setSystemTime(Date.now() + 31_000);
      await expect(verify("x1")).rejects.toBeInstanceOf(AuthkitUnavailableError);
      // Each token naming an unknown key would otherwise ask AuthKit again.
      await expect(verify("x2")).rejects.toBeInstanceOf(AgentTokenError);
      await expect(verify("x3")).rejects.toBeInstanceOf(AgentTokenError);
      expect(fetched).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not ask again within 30 seconds when the first read failed", async () => {
    let calls = 0;
    vi.stubGlobal("fetch", async () => {
      calls++;
      return new Response("down", { status: 503 });
    });
    const { privateKey } = await keys();
    const token = await sign(privateKey, { sub: "u" });
    const verify = () => verifyAgentToken(token, { issuer, audience, keys: authkitKeys(domain) });
    await expect(verify()).rejects.toBeInstanceOf(AuthkitUnavailableError);
    await expect(verify()).rejects.toThrow(new AuthkitUnavailableError(`${jwksUrl} could not be read just now; trying again shortly`));
    expect(calls).toBe(1);
  });

  it("says when AuthKit's keys cannot be read", async () => {
    vi.stubGlobal("fetch", async () => new Response("down", { status: 503 }));
    const { privateKey } = await keys();
    const token = await sign(privateKey, { sub: "u" });
    await expect(verifyAgentToken(token, { issuer, audience, keys: authkitKeys(domain) })).rejects.toThrow(
      new AuthkitUnavailableError(`Reading ${jwksUrl} answered 503`),
    );
  });
});
