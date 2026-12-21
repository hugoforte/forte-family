import { describe, expect, it } from "vitest";
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWTPayload } from "jose";
import { verifyAgentToken } from "./agentToken";

const issuer = "https://example-family.authkit.app";
const audience = "https://example-family.convex.site/mcp";

async function keys() {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const jwk = { ...(await exportJWK(publicKey)), kid: "k1", alg: "RS256" };
  return { privateKey, jwks: createLocalJWKSet({ keys: [jwk] }) };
}

async function sign(privateKey: CryptoKey, claims: JWTPayload, opts: { exp?: string; iss?: string; aud?: string } = {}) {
  return await new SignJWT(claims)
    .setProtectedHeader({ alg: "RS256", kid: "k1" })
    .setIssuer(opts.iss ?? issuer)
    .setAudience(opts.aud ?? audience)
    .setIssuedAt()
    .setExpirationTime(opts.exp ?? "5m")
    .sign(privateKey);
}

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
      await expect(verifyAgentToken(token, { issuer, audience, keys: jwks })).rejects.toThrow();
    }
  });

  it("refuses a token issued to an AI agent rather than a person, and one with no subject", async () => {
    const { privateKey, jwks } = await keys();
    await expect(
      verifyAgentToken(await sign(privateKey, { sub: "user_parent", sub_profile: "ai_agent" }), { issuer, audience, keys: jwks }),
    ).rejects.toThrow("not issued to a person");
    await expect(verifyAgentToken(await sign(privateKey, {}), { issuer, audience, keys: jwks })).rejects.toThrow(
      "no subject",
    );
  });
});
