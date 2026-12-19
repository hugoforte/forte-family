import { defineApp } from "convex/server";
import { v } from "convex/values";

// WORKOS_CLIENT_ID names the AuthKit application whose tokens this deployment
// accepts. WORKOS_API_KEY lets members.linkCurrentMember read a signed-in
// user's verified email address, which WorkOS access tokens do not carry.
const app = defineApp({
  env: {
    WORKOS_CLIENT_ID: v.string(),
    WORKOS_API_KEY: v.string(),
  },
});

export default app;
