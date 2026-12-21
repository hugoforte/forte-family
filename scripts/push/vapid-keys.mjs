#!/usr/bin/env node
// Makes a new VAPID key pair for push notifications and hands it, with the
// subject, to `npx convex env ...` on its stdin, so the private key never
// shows in a terminal, a file or a command line:
//
//   node scripts/push/vapid-keys.mjs https://family.example.org env set --deployment <name>
//   node scripts/push/vapid-keys.mjs https://family.example.org env default set --type preview --deployment <name>
import { spawn } from "node:child_process";
import webpush from "web-push";

const [subject, ...convexArgs] = process.argv.slice(2);
if (!subject || !/^(mailto:|https:\/\/)/.test(subject)) {
  console.error("Give the subject first: a mailto: address or an https:// URL where the push services can reach the Family's admin.");
  process.exit(2);
}
if (convexArgs[0] !== "env" || !convexArgs.includes("set")) {
  console.error("Then give the `npx convex` command that sets the variables, such as: env set --deployment <name>");
  process.exit(2);
}

const { publicKey, privateKey } = webpush.generateVAPIDKeys();
// npx is a .cmd script on Windows, which only a shell can start; no argument
// carries a secret.
const child = spawn("npx", ["convex", ...convexArgs], { stdio: ["pipe", "inherit", "inherit"], shell: process.platform === "win32" });
child.stdin.end(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=${subject}\n`);
child.on("error", (err) => {
  console.error(`Could not start npx convex: ${err.message}`);
  process.exit(1);
});
child.on("exit", (code) => process.exit(code ?? 1));
