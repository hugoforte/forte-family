import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

const authKit = (name: string) => fileURLToPath(new URL(`./node_modules/@workos-inc/${name}/dist/index.mjs`, import.meta.url));

export default defineConfig({
  plugins: [react()],
  test: {
    server: { deps: { inline: ["convex-test"] } },
    projects: [
      {
        extends: true,
        test: {
          name: "convex",
          include: ["convex/**/*.test.ts"],
          environment: "edge-runtime",
          setupFiles: ["./convex/test.offline.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "app",
          include: ["src/**/*.test.{ts,tsx}"],
          environment: "jsdom",
          setupFiles: ["./src/test/setup.ts"],
          server: { deps: { inline: [/@workos-inc/] } },
        },
        // With inline, so that each tab in MemberSession.test.tsx has an
        // AuthKit of its own: by its name, Node loads it once for all.
        resolve: {
          alias: {
            "@workos-inc/authkit-react": authKit("authkit-react"),
            "@workos-inc/authkit-js": authKit("authkit-js"),
          },
        },
      },
      {
        extends: true,
        test: {
          name: "scripts",
          include: ["scripts/**/*.test.mjs"],
          environment: "node",
        },
      },
    ],
  },
});
