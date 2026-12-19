import { defineApp } from "convex/server";
import { v } from "convex/values";

// WORKOS_CLIENT_ID names the AuthKit application whose tokens this deployment
// accepts. WORKOS_API_KEY lets members.linkCurrentMember read a signed-in
// user's verified email address, which WorkOS access tokens do not carry.
// ALLOW_DEMO_SEED is "true" only on preview and dev deployments: seed:preview
// refuses to run anywhere else, so production never gets the made-up Family.
const app = defineApp({
  env: {
    WORKOS_CLIENT_ID: v.string(),
    WORKOS_API_KEY: v.string(),
    ALLOW_DEMO_SEED: v.optional(v.string()),
  },
});

export default app;
