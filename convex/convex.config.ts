import { defineApp } from "convex/server";
import { v } from "convex/values";

// WORKOS_CLIENT_ID names the AuthKit application whose tokens this deployment
// accepts. WORKOS_API_KEY lets members.linkCurrentMember read a signed-in
// user's verified email address, which WorkOS access tokens do not carry, and
// lets signInSetup.ts make the WorkOS user a new Member signs in as.
// ALLOW_DEMO_SEED is "true" only on preview and dev deployments: seed:preview
// refuses to run anywhere else, so production never gets the made-up Family.
// Preview and dev deployments make no WorkOS users (lib/workosUsers.ts).
// WORKOS_AUTHKIT_DOMAIN (the AuthKit domain, such as example.authkit.app) lets
// outside AI clients sign in to the MCP endpoint (mcp.ts); unset, it is off.
// MCP_PUBLIC_ORIGIN (such as https://family.example.com) is the app's own
// origin when its host forwards /mcp here; unset, the MCP URL is the
// deployment's own site URL.
// WORKER_TOKEN_SHA256 is the SHA-256 (hex) of the Worker's key (worker.ts);
// unset, no Worker can connect.
// VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT (a mailto: or https
// URL) sign push notifications: lib/pushConfig.ts reads them and pushNode.ts
// signs with them. Unless all three are set, push is off.
// CONNECTORS lists the ids of the Connectors this Family uses (connectors/),
// comma-separated; unset, none. CONNECTOR_SEALING_KEY (32 random bytes,
// base64) seals their sign-ins (lib/sealing.ts); docs/guides/connectors.md.
const app = defineApp({
  env: {
    WORKOS_CLIENT_ID: v.string(),
    WORKOS_API_KEY: v.string(),
    ALLOW_DEMO_SEED: v.optional(v.string()),
    WORKOS_AUTHKIT_DOMAIN: v.optional(v.string()),
    MCP_PUBLIC_ORIGIN: v.optional(v.string()),
    WORKER_TOKEN_SHA256: v.optional(v.string()),
    VAPID_PUBLIC_KEY: v.optional(v.string()),
    VAPID_PRIVATE_KEY: v.optional(v.string()),
    VAPID_SUBJECT: v.optional(v.string()),
    CONNECTORS: v.optional(v.string()),
    CONNECTOR_SEALING_KEY: v.optional(v.string()),
  },
});

export default app;
