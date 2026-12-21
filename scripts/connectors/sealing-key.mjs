#!/usr/bin/env node
// Makes a new key that seals Connections' sign-ins (32 random bytes, base64)
// and hands it to `npx convex env ...` on its stdin, so it never shows in a
// terminal, a file or a command line:
//
//   node scripts/connectors/sealing-key.mjs env set --deployment <name>
//   node scripts/connectors/sealing-key.mjs env default set --type preview --deployment <name>
//
// A new key leaves every sealed sign-in unopenable: each Member connects
// their services again.
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";

const convexArgs = process.argv.slice(2);
if (convexArgs[0] !== "env" || !convexArgs.includes("set")) {
  console.error("Give the `npx convex` command that sets the variable, such as: env set --deployment <name>");
  process.exit(2);
}

const key = randomBytes(32).toString("base64");
// npx is a .cmd script on Windows, which only a shell can start; no argument
// carries a secret.
const child = spawn("npx", ["convex", ...convexArgs], { stdio: ["pipe", "inherit", "inherit"], shell: process.platform === "win32" });
child.stdin.end(`CONNECTOR_SEALING_KEY=${key}\n`);
child.on("error", (err) => {
  console.error(`Could not start npx convex: ${err.message}`);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 1));
