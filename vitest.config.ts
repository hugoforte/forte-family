import { availableParallelism } from "node:os";
import { defineConfig } from "vitest/config";
import react from "@vitejs/plugin-react";

// The limits keep a test that runs away from taking the whole PC. Each file has
// a process of its own (the pool "forks"), which execArgv reaches; it limits the
// JavaScript heap only. `npm test` runs under scripts/limits/limited.mjs, which
// limits the memory of all processes together and the time of the whole run,
// also of a test that never lets go of its thread: no timeout here ends that.
export default defineConfig({
  plugins: [react()],
  test: {
    execArgv: ["--max-old-space-size=1536"],
    maxWorkers: Math.max(1, Math.min(6, availableParallelism() - 1)),
    testTimeout: 5_000,
    hookTimeout: 10_000,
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
