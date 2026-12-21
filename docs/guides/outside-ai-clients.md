# Outside AI clients

How an AI client outside ForteFamily (a chat app or a coding agent that speaks MCP) signs in as a Member and acts as that Member's Agent. The words follow [GLOSSARY.md](../../GLOSSARY.md); the rules come from [ADR-0003](../adr/0003-workos-authkit-for-sign-in.md) and [ADR-0005](../adr/0005-agents-act-through-access-and-proposals.md).

## How it works

- Each deployment serves an MCP server at `https://<deployment>.convex.site/mcp`: one POST per JSON-RPC message, a JSON answer, no sessions and no server-sent events.
- The client signs in over OAuth through the Family's AuthKit, as a Member. AuthKit gives it an access token for that URL, valid for a few minutes, which the client refreshes on its own. The token is never a long-lived key.
- The endpoint checks the token against AuthKit's keys, its issuer and its audience (the MCP URL), and refuses one issued to an autonomous AI agent rather than a person. A sign-in that is no Member of the Family gets nothing.
- The client then acts as **that Member's Agent**: it never has more Access than its Member, and Agents start with Off in every Area until a Parent changes it on the Access page. At Suggest, and for the fixed list of changes such as deleting, its changes wait as Proposals for a Parent.
- Only the MCP endpoint accepts these tokens. The app's backend functions accept only the app's own sign-in (`convex/auth.config.ts`), so an Agent's token opens nothing but the MCP tools.
- Without the setup below the endpoint answers 404. Preview deployments stay that way, since each has its own URL.

### Tools

| Tool | What it gives |
|---|---|
| `who_am_i` | Whose Agent the client is, and its Access in every Area |
| `list_members` | The Members' names and whether each is a Parent or a Child |
| `my_proposals` | The Agent's newest Proposals and how they were decided |

Each later slice adds the tools of its Area, behind the same Access checks.

## Set it up for a deployment

1. In the WorkOS dashboard, for the environment the deployment's AuthKit application is in, open _Connect_, then _Configuration_:
   - Turn on **Client ID Metadata Document**, which current MCP clients use to register.
   - Turn on **Dynamic Client Registration** too, for older clients.
   - Add the deployment's MCP URL, `https://<deployment>.convex.site/mcp`, as a **Resource Indicator**.
2. Note the environment's AuthKit domain (such as `example-family.authkit.app`, shown under _Domains_) and set it on the deployment:

   ```sh
   npx convex env set WORKOS_AUTHKIT_DOMAIN example-family.authkit.app --prod
   ```

3. Check: `https://<deployment>.convex.site/.well-known/oauth-protected-resource/mcp` names the MCP URL and the AuthKit domain.

## Connect a client

Add a custom connector, or remote MCP server, with the MCP URL. The client opens the Family's sign-in page; sign in as the Member the client should act for. A Parent then sets that Member's Agent's Access on the Access page; until then `who_am_i` shows Off everywhere.

To stop a client, a Parent sets its Member's Agent to Off in every Area. Removing the Member stops it at once.
