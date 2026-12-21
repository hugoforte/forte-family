// The Family's MCP server for outside AI clients (ADR-0003, ADR-0005). A
// client signs in through AuthKit as a Member and then acts as that Member's
// Agent, within the Access a Parent gave the Agent.
import { v } from "convex/values";
import { createRemoteJWKSet, type JWTVerifyGetKey } from "jose";
import { env, httpAction, internalQuery } from "./_generated/server";
import { internal } from "./_generated/api";
import { agentFor, levelFor } from "./lib/access";
import { ACCESS_LEVEL_NAMES, AREA_NAMES, AREAS, PROPOSAL_STATUS_NAMES } from "./lib/accessRules";
import { AgentTokenError, verifyAgentToken } from "./lib/agentToken";
import { handleMcpMessage, type McpTool } from "./lib/mcp";
import { allMembers } from "./members";
import { roleValidator } from "./schema";

const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_PROPOSALS = 50;

// --- What the tools read, for the Agent of the Member a token names. -------

const signIn = { workosUserId: v.string() };

export const whoAmI = internalQuery({
  args: signIn,
  returns: v.union(
    v.null(),
    v.object({
      actingFor: v.string(),
      member: v.object({ name: v.string(), role: roleValidator }),
      // By Area name: Off, See, Suggest or Act.
      access: v.record(v.string(), v.string()),
    }),
  ),
  handler: async (ctx, { workosUserId }) => {
    const agent = await agentFor(ctx, workosUserId);
    if (!agent) return null;
    const access: Record<string, string> = {};
    for (const area of AREAS) access[AREA_NAMES[area]] = ACCESS_LEVEL_NAMES[await levelFor(ctx, agent, area)];
    return {
      actingFor: `${agent.member.name}'s Agent`,
      member: { name: agent.member.name, role: agent.member.role },
      access,
    };
  },
});

export const members = internalQuery({
  args: signIn,
  returns: v.array(v.object({ name: v.string(), role: roleValidator })),
  handler: async (ctx, { workosUserId }) => {
    if (!(await agentFor(ctx, workosUserId))) return [];
    return (await allMembers(ctx)).map((m) => ({ name: m.name, role: m.role }));
  },
});

export const myProposals = internalQuery({
  args: signIn,
  returns: v.array(
    v.object({
      summary: v.string(),
      area: v.string(),
      status: v.string(),
      decidedBy: v.optional(v.string()),
      proposedAt: v.string(),
    }),
  ),
  handler: async (ctx, { workosUserId }) => {
    const agent = await agentFor(ctx, workosUserId);
    if (!agent) return [];
    const proposals = await ctx.db
      .query("proposals")
      .withIndex("by_proposer", (q) => q.eq("proposerKind", "agent").eq("proposerId", agent.member._id))
      .order("desc")
      .take(MAX_PROPOSALS);
    return proposals.map((p) => ({
      summary: p.summary,
      area: AREA_NAMES[p.area],
      status: PROPOSAL_STATUS_NAMES[p.status],
      decidedBy: p.decidedByName,
      proposedAt: new Date(p._creationTime).toISOString(),
    }));
  },
});

// --- HTTP: the endpoint and its OAuth metadata (RFC 9728). ------------------

// The AuthKit domain whose MCP tokens this deployment accepts. Unset on
// deployments where no outside AI client may sign in, such as previews.
function authkitDomain(): string | null {
  return env.WORKOS_AUTHKIT_DOMAIN || null;
}

const resourceUrl = () => `${env.CONVEX_SITE_URL}/mcp`;
const metadataUrl = () => `${env.CONVEX_SITE_URL}/.well-known/oauth-protected-resource/mcp`;

const keysByDomain = new Map<string, JWTVerifyGetKey>();
function keysFor(domain: string): JWTVerifyGetKey {
  let keys = keysByDomain.get(domain);
  if (!keys) {
    keys = createRemoteJWKSet(new URL(`https://${domain}/oauth2/jwks`));
    keysByDomain.set(domain, keys);
  }
  return keys;
}

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", ...headers } });

const notSetUp = () => json({ error: "Outside AI clients cannot sign in to this deployment" }, 404);

function signInNeeded(error?: string) {
  const parts = [
    ...(error ? [`error="${error}"`, `error_description="Sign in again"`] : []),
    `resource_metadata="${metadataUrl()}"`,
  ];
  return json({ error: error ? "Invalid token" : "Sign in first" }, 401, { "WWW-Authenticate": `Bearer ${parts.join(", ")}` });
}

export const endpoint = httpAction(async (ctx, request) => {
  const domain = authkitDomain();
  if (!domain) return notSetUp();
  const token = request.headers.get("Authorization")?.match(/^Bearer (.+)$/)?.[1];
  if (!token) return signInNeeded();
  let workosUserId: string;
  try {
    ({ workosUserId } = await verifyAgentToken(token, { issuer: `https://${domain}`, audience: resourceUrl(), keys: keysFor(domain) }));
  } catch (err) {
    if (err instanceof AgentTokenError) return signInNeeded("invalid_token");
    throw err;
  }
  if (!(await ctx.runQuery(internal.mcp.whoAmI, { workosUserId }))) {
    return json({ error: "This sign-in is not a Member of this Family" }, 403);
  }

  const text = await request.text();
  if (text.length > MAX_MESSAGE_BYTES) return json({ error: "Message too large" }, 413);
  let message: unknown;
  try {
    message = JSON.parse(text);
  } catch {
    return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Not JSON" } }, 400);
  }

  const tools: McpTool[] = [
    {
      name: "who_am_i",
      description: "Whose Agent you are, and your Access in every Area of the Family (Off, See, Suggest or Act).",
      run: () => ctx.runQuery(internal.mcp.whoAmI, { workosUserId }),
    },
    {
      name: "list_members",
      description: "The Family's Members: their names and whether each is a Parent or a Child.",
      run: () => ctx.runQuery(internal.mcp.members, { workosUserId }),
    },
    {
      name: "my_proposals",
      description: "Your newest Proposals: changes you asked for that wait for a Parent, or that a Parent approved or declined.",
      run: () => ctx.runQuery(internal.mcp.myProposals, { workosUserId }),
    },
  ];
  const reply = await handleMcpMessage(message, tools);
  return reply.body === undefined ? new Response(null, { status: reply.status }) : json(reply.body, reply.status);
});

export const onlyPost = httpAction(async () => new Response(null, { status: 405, headers: { Allow: "POST" } }));

export const protectedResource = httpAction(async () => {
  const domain = authkitDomain();
  if (!domain) return notSetUp();
  return json({
    resource: resourceUrl(),
    authorization_servers: [`https://${domain}`],
    bearer_methods_supported: ["header"],
  });
});

// For clients that look for the authorization server's metadata on the MCP
// server's own host.
export const authorizationServer = httpAction(async () => {
  const domain = authkitDomain();
  if (!domain) return notSetUp();
  const res = await fetch(`https://${domain}/.well-known/oauth-authorization-server`);
  if (!res.ok) throw new Error(`Reading AuthKit's metadata from ${domain} failed: ${res.status}`);
  return json(await res.json());
});
