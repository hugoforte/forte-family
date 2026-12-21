// The access tokens outside AI clients get from AuthKit's MCP authorization
// (ADR-0003). They are checked only here, by the MCP endpoint, never by
// auth.config.ts: no other function accepts them, so an Agent can do nothing
// but what the MCP tools allow.
import { jwtVerify, type JWTVerifyGetKey } from "jose";

export class AgentTokenError extends Error {}

export async function verifyAgentToken(
  token: string,
  { issuer, audience, keys }: { issuer: string; audience: string; keys: JWTVerifyGetKey },
): Promise<{ workosUserId: string }> {
  let payload;
  try {
    ({ payload } = await jwtVerify(token, keys, { issuer, audience, algorithms: ["RS256"] }));
  } catch (err) {
    throw new AgentTokenError(`Invalid MCP token: ${(err as Error).message}`);
  }
  // AuthKit signs tokens of autonomous AI agents with the same key; only a
  // person's sign-in makes their Member's Agent.
  if (payload.sub_profile === "ai_agent") throw new AgentTokenError("This token was not issued to a person");
  if (!payload.sub) throw new AgentTokenError("This token has no subject");
  return { workosUserId: payload.sub };
}
