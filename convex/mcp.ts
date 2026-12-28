// The Family's MCP server for outside AI clients (ADR-0003, ADR-0005). A
// client signs in through AuthKit as a Member and then acts as that Member's
// Agent, within the Access a Parent gave the Agent.
import { ConvexError, v } from "convex/values";
import { env, httpAction, internalQuery, type QueryCtx } from "./_generated/server";
import { internal } from "./_generated/api";
import { agentFor, levelFor } from "./lib/access";
import { ACCESS_LEVEL_NAMES, AREA_NAMES, AREAS, PROPOSAL_STATUS_NAMES, type Area } from "./lib/accessRules";
import { AgentTokenError, AuthkitUnavailableError, authkitKeys, verifyAgentToken } from "./lib/agentToken";
import { DATA, handleMcpMessage, type McpTool } from "./lib/mcp";
import { allSeen } from "./lib/seen";
import { allMembers } from "./members";
import { choresAndRewardsTools } from "./mcpChores";
import { foodTools } from "./mcpFood";
import { trainingTools } from "./mcpTraining";
import { roleValidator } from "./schema";

const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_PROPOSALS = 50;

// --- What the tools read, for the Agent of the Member a token names. -------

const signIn = { workosUserId: v.string() };

// The Agent, and the Areas it may at least see. A Member who left, or whose
// sign-in was reset, has no Agent.
async function agentWithAreas(ctx: QueryCtx, workosUserId: string) {
  const agent = await agentFor(ctx, workosUserId);
  if (!agent) throw new ConvexError("This sign-in is no longer a Member of this Family");
  const levels = new Map<Area, Awaited<ReturnType<typeof levelFor>>>();
  for (const area of AREAS) levels.set(area, await levelFor(ctx, agent, area));
  return { agent, levels, visible: AREAS.filter((a) => levels.get(a) !== "off") };
}

// An Agent with Off in every Area learns nothing about the Family.
function requireSomeAccess(visible: Area[]) {
  if (visible.length === 0) throw new ConvexError("A Parent has not given you Access to any Area yet");
}

export const isMember = internalQuery({
  args: signIn,
  returns: v.boolean(),
  handler: async (ctx, { workosUserId }) => (await agentFor(ctx, workosUserId)) !== null,
});

export const whoAmI = internalQuery({
  args: signIn,
  returns: v.object({
    actingFor: v.string(),
    member: v.object({ name: v.string(), role: roleValidator }),
    // By Area name: Off, See, Suggest or Act.
    access: v.record(v.string(), v.string()),
  }),
  handler: async (ctx, { workosUserId }) => {
    const { agent, levels } = await agentWithAreas(ctx, workosUserId);
    const access: Record<string, string> = {};
    for (const [area, level] of levels) access[AREA_NAMES[area]] = ACCESS_LEVEL_NAMES[level];
    return {
      actingFor: `${agent.member.name}'s Agent`,
      member: { name: agent.member.name, role: agent.member.role },
      access,
    };
  },
});

export const members = internalQuery({
  args: signIn,
  returns: v.object({ members: v.array(v.object({ name: v.string(), role: roleValidator })) }),
  handler: async (ctx, { workosUserId }) => {
    requireSomeAccess((await agentWithAreas(ctx, workosUserId)).visible);
    return { members: (await allMembers(ctx)).map((m) => ({ name: m.name, role: m.role })) };
  },
});

export const myProposals = internalQuery({
  args: signIn,
  returns: v.object({
    about: v.optional(v.string()),
    proposals: v.array(
      v.object({
        summary: v.string(),
        area: v.string(),
        status: v.string(),
        decidedBy: v.optional(v.string()),
        proposedAt: v.string(),
      }),
    ),
  }),
  handler: async (ctx, { workosUserId }) => {
    const { agent, visible } = await agentWithAreas(ctx, workosUserId);
    requireSomeAccess(visible);
    const proposals = await ctx.db
      .query("proposals")
      .withIndex("by_proposer", (q) => q.eq("proposerKind", "agent").eq("proposerId", agent.member._id))
      .order("desc")
      .take(MAX_PROPOSALS);
    // Not those in an Area a Parent has since turned Off.
    const shown = proposals.filter((p) => visible.includes(p.area));
    return allSeen({
      // A summary names what somebody else typed too: "Tacos and not Stew".
      ...(shown.length > 0 && { about: DATA }),
      proposals: shown.map((p) => ({
        summary: p.summary,
        area: AREA_NAMES[p.area],
        status: PROPOSAL_STATUS_NAMES[p.status],
        decidedBy: p.decidedByName,
        proposedAt: new Date(p._creationTime).toISOString(),
      })),
    });
  },
});

// --- HTTP: the endpoint and its OAuth metadata (RFC 9728). ------------------

// The AuthKit domain whose MCP tokens this deployment accepts, such as
// example.authkit.app. Unset on deployments where no outside AI client may
// sign in, such as previews.
function authkitDomain(): string | null {
  const domain = env.WORKOS_AUTHKIT_DOMAIN;
  if (!domain) return null;
  if (!/^[a-z0-9.-]+$/i.test(domain)) {
    throw new Error(`WORKOS_AUTHKIT_DOMAIN must be a bare host name such as example.authkit.app, not ${domain}`);
  }
  return domain;
}

// The origin clients reach the MCP server at: the app's own domain when its
// host forwards /mcp here (MCP_PUBLIC_ORIGIN), else this deployment's own
// site URL. The metadata stays on the site URL: hosts such as Vercel do not
// forward /.well-known, and RFC 9728 lets it live apart from the resource.
function publicOrigin(): string {
  const origin = env.MCP_PUBLIC_ORIGIN;
  if (origin === undefined) return env.CONVEX_SITE_URL;
  let parsed: URL | null = null;
  try {
    parsed = new URL(origin);
  } catch {
    // Reported below.
  }
  if (parsed?.protocol !== "https:" || parsed.origin !== origin) {
    throw new Error(
      `MCP_PUBLIC_ORIGIN must be a lowercase https origin with no path or trailing slash, such as https://family.example.com, not ${origin}`,
    );
  }
  return origin;
}

const resourceUrl = () => `${publicOrigin()}/mcp`;
// Tokens for the deployment's own URL stay good too, so connectors keep working
// while the Resource Indicator moves to the app's domain.
const acceptedAudiences = () => [...new Set([resourceUrl(), `${env.CONVEX_SITE_URL}/mcp`])];
const metadataUrl = () => `${env.CONVEX_SITE_URL}/.well-known/oauth-protected-resource/mcp`;

const json = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });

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
  // A bad MCP_PUBLIC_ORIGIN fails every request, not only signed-in ones.
  resourceUrl();
  // MCP clients are programs, not web pages; a page's request could come from
  // a site the Member happens to visit (DNS rebinding), so none is accepted.
  if (request.headers.has("Origin")) return json({ error: "Requests from web pages are not accepted" }, 403);
  const token = request.headers.get("Authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return signInNeeded();
  let workosUserId: string;
  try {
    ({ workosUserId } = await verifyAgentToken(token, {
      issuer: `https://${domain}`,
      audience: acceptedAudiences(),
      keys: authkitKeys(domain),
    }));
  } catch (err) {
    if (err instanceof AgentTokenError) {
      console.log(`Refused an MCP token: ${err.message}`);
      return signInNeeded("invalid_token");
    }
    if (err instanceof AuthkitUnavailableError) {
      console.error(err.message);
      return json({ error: "The Family's sign-in service cannot be reached; try again later" }, 503);
    }
    throw err;
  }
  if (!(await ctx.runQuery(internal.mcp.isMember, { workosUserId }))) {
    return json(
      {
        error:
          "This sign-in is not linked to a Member of this Family. A Member signs in to the Family's app once, then tries again; anyone else asks a Parent",
      },
      403,
    );
  }

  const declared = Number(request.headers.get("Content-Length") ?? 0);
  if (declared > MAX_MESSAGE_BYTES) return json({ error: "Message too large" }, 413);
  const bytes = await request.arrayBuffer();
  if (bytes.byteLength > MAX_MESSAGE_BYTES) return json({ error: "Message too large" }, 413);
  let message: unknown;
  try {
    message = JSON.parse(new TextDecoder().decode(bytes));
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
      description:
        "Your newest Proposals: changes you asked for that wait for a Parent, or that a Parent approved or declined.",
      run: () => ctx.runQuery(internal.mcp.myProposals, { workosUserId }),
    },
    ...foodTools(ctx, workosUserId),
    ...choresAndRewardsTools(ctx, workosUserId),
    ...trainingTools(ctx, workosUserId),
  ];
  const reply = await handleMcpMessage(message, tools);
  return reply.body === undefined
    ? new Response(null, { status: reply.status, headers: { "Cache-Control": "no-store" } })
    : json(reply.body, reply.status);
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
