// @ts-check
// Whether an export of the made-up Family may be kept for the next run. This
// repository is public and so is what its jobs keep: whoever opens a pull request
// can read the cache of main. So an export with a key, a password or a token in it
// is not kept.
import { readZip } from "../backup/lib.mjs";

/** What a key or a token looks like, whoever's it is. @type {[string, RegExp][]} */
const LOOKS = [
  ["a token of a session (JWT)", /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}/],
  ["a key of WorkOS", /\bsk_(test|live)_\w+/],
  ["a key of Convex", /\b(prod|dev|preview|project):[\w:-]+\|[\w+/=-]{16,}/],
  ["a token of GitHub", /\b(gh[opsur]_|github_pat_)\w{20,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

// Fields that would hold one, such as the sealed sign-in of a Connection and the
// keys of a device that gets push notifications.
const SECRET_FIELD = /secret|password|passphrase|token|credential|sealed|(api|private|access|signing)_?key|^auth$|^p256dh$/i;
/** Where the pretend calendar's last read ended. */
const HARMLESS_FIELDS = ["syncToken"];

/** The ways in which a value may be written down. @param {string} value */
const writtenAs = (value) => {
  const bytes = Buffer.from(value);
  return [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value), bytes.toString("base64").replace(/=+$/, ""), bytes.toString("base64url"), bytes.toString("hex")];
};

/** The names of the fields, at any depth, that hold something secret. @param {unknown} value @returns {string[]} */
function secretFields(value) {
  if (Array.isArray(value)) return value.flatMap(secretFields);
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, held]) =>
    typeof held === "string" ? (held && SECRET_FIELD.test(name) && !HARMLESS_FIELDS.includes(name) ? [name] : []) : secretFields(held),
  );
}

/**
 * Why an export may not be kept: which of its files holds what, without a word of
 * what is in there. Empty when it may.
 * @param {Uint8Array} zip from `convex export`
 * @param {Record<string, string>} secrets those of this run, by name
 */
export function secretsIn(zip, secrets) {
  const files = readZip(zip);
  // One that was read wrongly would seem to hold nothing.
  if (!files.get("members/documents.jsonl")?.length) throw new Error("The export has no Members, so it is not one of the made-up Family.");
  /** @type {string[]} */
  const found = [];
  // The zip itself too: its names and notes are not in any of its files.
  for (const [file, bytes] of new Map([["the zip", Buffer.from(zip)], ...files])) {
    for (const [name, value] of Object.entries(secrets)) {
      if (!value) throw new Error(`No value for ${name} to look for.`);
      if (writtenAs(value).some((text) => bytes.includes(text))) found.push(`${file} holds ${name}`);
    }
    const text = bytes.toString("latin1");
    for (const [what, look] of LOOKS) if (look.test(text)) found.push(`${file} holds ${what}`);
    if (file.endsWith("/documents.jsonl")) {
      const names = text.split("\n").flatMap((line) => (line.trim() ? secretFields(JSON.parse(line)) : []));
      for (const name of new Set(names)) found.push(`${file} has a field "${name}"`);
    }
  }
  return found;
}
