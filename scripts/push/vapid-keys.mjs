#!/usr/bin/env node
// Makes a new VAPID key pair for push notifications and writes it, with the
// subject, as .env lines for `npx convex env set` to read from a pipe:
//
//   node scripts/push/vapid-keys.mjs https://family.example.org | npx convex env set --deployment <name>
//
// The private key never reaches a terminal, a file or a command line: the
// script refuses to write to a terminal.
import webpush from "web-push";

const subject = process.argv[2];
if (!subject || !/^(mailto:|https:\/\/)/.test(subject)) {
  console.error("Give the subject: a mailto: address or an https:// URL where the push services can reach the Family's admin.");
  process.exit(2);
}
if (process.stdout.isTTY) {
  console.error("This writes a private key: pipe it into `npx convex env set`, never to the terminal.");
  process.exit(2);
}
const { publicKey, privateKey } = webpush.generateVAPIDKeys();
process.stdout.write(`VAPID_PUBLIC_KEY=${publicKey}\nVAPID_PRIVATE_KEY=${privateKey}\nVAPID_SUBJECT=${subject}\n`);
