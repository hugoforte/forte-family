// The access tokens outside AI clients get from AuthKit's MCP authorization
// (ADR-0003). They are checked only here, by the MCP endpoint, never by
// auth.config.ts: no other function accepts them, so an Agent can do nothing
// but what the MCP tools allow.
import { createLocalJWKSet, errors, jwtVerify, type JSONWebKeySet, type JWTVerifyGetKey } from "jose";

// The token is no good: the client should sign in again.
export class AgentTokenError extends Error {}

// AuthKit's keys could not be read, so no token can be judged.
export class AuthkitUnavailableError extends Error {}

// What a forged, expired or misdirected token gives. Any other error (AuthKit
// unreachable, a bug) is not the token's fault and surfaces.
const TOKEN_ERRORS = new Set([
  "ERR_JWT_EXPIRED",
  "ERR_JWT_CLAIM_VALIDATION_FAILED",
  "ERR_JWT_INVALID",
  "ERR_JWS_INVALID",
  "ERR_JWS_SIGNATURE_VERIFICATION_FAILED",
  "ERR_JWKS_NO_MATCHING_KEY",
  "ERR_JWKS_MULTIPLE_MATCHING_KEYS",
  "ERR_JOSE_ALG_NOT_ALLOWED",
  "ERR_JOSE_NOT_SUPPORTED",
]);

export async function verifyAgentToken(
  token: string,
  { issuer, audience, keys }: { issuer: string; audience: string; keys: JWTVerifyGetKey },
): Promise<{ workosUserId: string }> {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keys, {
      issuer,
      audience,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
      clockTolerance: 30,
    }));
  } catch (err) {
    if (err instanceof errors.JOSEError && TOKEN_ERRORS.has(err.code)) {
      throw new AgentTokenError(`Invalid MCP token: ${err.message}`);
    }
    throw err;
  }
  // AuthKit signs tokens of autonomous AI agents with the same key; only a
  // person's sign-in makes their Member's Agent.
  if (payload.sub_profile === "ai_agent") throw new AgentTokenError("This token was not issued to a person");
  return { workosUserId: payload.sub! };
}

// AuthKit's signing keys, read from its JWKS URL and kept for an hour. A token
// whose key the kept set lacks, or whose signature fails against it, makes
// one more read, at most every 30 seconds, so AuthKit's key rotation works
// and forged tokens cannot make this deployment hammer AuthKit.
const KEEP_MS = 60 * 60 * 1000;
const COOLDOWN_MS = 30 * 1000;
const kept = new Map<string, { set: JWTVerifyGetKey; readAt: number }>();

async function readKeys(domain: string) {
  const url = `https://${domain}/oauth2/jwks`;
  let res: Response;
  try {
    res = await fetch(url);
  } catch (err) {
    throw new AuthkitUnavailableError(`Reading ${url} failed: ${(err as Error).message}`);
  }
  if (!res.ok) throw new AuthkitUnavailableError(`Reading ${url} answered ${res.status}`);
  const entry = { set: createLocalJWKSet((await res.json()) as JSONWebKeySet), readAt: Date.now() };
  kept.set(domain, entry);
  return entry;
}

export function authkitKeys(domain: string): JWTVerifyGetKey {
  return async (header, token) => {
    let entry = kept.get(domain);
    if (!entry || Date.now() - entry.readAt > KEEP_MS) entry = await readKeys(domain);
    try {
      return await entry.set(header, token);
    } catch (err) {
      if (!(err instanceof errors.JWKSNoMatchingKey) || Date.now() - entry.readAt < COOLDOWN_MS) throw err;
      return await (await readKeys(domain)).set(header, token);
    }
  };
}

// For tests.
export function forgetAuthkitKeys() {
  kept.clear();
}
