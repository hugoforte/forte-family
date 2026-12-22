import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// vercel.json's rewrites run only on Vercel, and the MCP one only on the
// production host, so no preview exercises them: these checks stand in.
const config = JSON.parse(readFileSync(new URL("../../vercel.json", import.meta.url), "utf8"));

/** The first rewrite whose source matches the path (Vercel's order: first match wins). */
function firstMatch(path) {
  return config.rewrites.find((r) => new RegExp(`^${r.source}$`).test(path));
}

describe("vercel.json", () => {
  it("forwards /mcp on the production host to a Convex deployment, before the app's page fallback", () => {
    const rule = firstMatch("/mcp");
    expect(rule.destination).toMatch(/^https:\/\/[a-z0-9-]+\.convex\.site\/mcp$/);
    expect(rule.has).toEqual([{ type: "host", value: expect.stringMatching(/^[a-z0-9.-]+$/) }]);
  });

  it("forwards no /.well-known path, which Vercel does not let a rewrite touch", () => {
    expect(firstMatch("/.well-known/oauth-protected-resource/mcp")).toBeUndefined();
    expect(firstMatch("/.well-known/oauth-protected-resource")).toBeUndefined();
  });

  it("still serves the app's page for its own routes", () => {
    expect(firstMatch("/access").destination).toBe("/index.html");
  });
});
