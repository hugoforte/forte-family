// @ts-check
// Whether an export of the made-up Family may be kept for the next run. This
// repository is public and so is what its jobs keep: whoever opens a pull request
// can read the cache of main. So an export with a key, a password or a token in it
// is not kept.
//
// The run knows its own secrets and looks for them as they are. It does not know the
// sessions of the test accounts, which only the browsers have: those it finds by the
// look of a value, by the name of a field, and by keeping only the tables named here.
import { isUtf8 } from "node:buffer";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { readZip } from "../backup/lib.mjs";

/** What a key or a token looks like, whoever's it is. @type {[string, RegExp][]} */
const LOOKS = [
  ["a token of a session (JWT)", /\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.[\w-]{8,}/],
  ["a key of WorkOS", /\bsk_(test|live)_\w+/],
  ["a key of Convex", /\b(prod|dev|preview|project):[\w:-]+\|[\w+/=-]{16,}/],
  ["a token of GitHub", /\b(gh[opsur]_|github_pat_)\w{20,}/],
  ["a private key", /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
];

/** The tables whose rows anyone may read, as they are made up and open nothing. */
export const KEPT = [
  ...["agendaByAgents", "agendaItems", "agendaTakenOff", "meetingItems", "meetingLines", "meetingParts", "meetingSettings", "meetingTasks", "meetings"],
  ...["agentAreas", "agentUse"],
  ...["noteTexts", "notes"],
  ...["access", "activity", "aiWork", "calendarReads", "calendars", "chores", "doseCorrections", "doseReminders", "doses", "earlierVersions", "enrollments", "events"],
  ...["exercises", "family", "foodSettings", "healthDocuments", "healthShares", "mealWishes", "meals", "mealsListed", "medications", "meetingReminders", "members", "observations", "pointEntries", "projectTemplateTasks"],
  ...["projectTemplateUses", "projectTemplates", "projects", "proposals", "purchases", "recipeReads", "recipeSources", "recipeTexts", "recipes", "refusedWorkouts", "reminders", "rewards", "shoppingItems"],
  ...["taskChores", "taskDetails", "taskImportKeys", "taskImports", "taskOrders", "taskReminders", "taskRepeats", "taskSeries", "taskTaken", "tasks", "tasksOfParents", "visits", "workouts"],
];
/** Those that hold the sign-in to a service, or the keys of a device. A row in one is a reason to keep nothing. */
export const NEVER_KEPT = ["connections", "pushSubscriptions"];
// Convex's own: the names of the tables, and the stored files with the sum of each.
const CONVEX_OWN = ["_tables", "_storage"];

const SECRET_FIELD = /secret|password|passphrase|token|credential|sealed|(api|private|access|signing)_?key|^auth$|^p256dh$/i;
/** Where the pretend calendar's last read ended. */
const HARMLESS_FIELDS = ["calendarReads.syncToken"];

const USER_ID = /^user_[0-9A-Z]{26}$/;
/** Whether a text has a word as WorkOS writes a refresh token: long, with small and capital letters and digits. @param {string} text */
const hasTokenLook = (text) => (text.match(/[\w-]{20,}/g) ?? []).some((word) => /[a-z]/.test(word) && /[A-Z]/.test(word) && /\d/.test(word) && !USER_ID.test(word));

/** Whether a text has an address of the mail that is not of a domain for examples. @param {string} text */
const hasRealAddress = (text) => (text.match(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g) ?? []).some((address) => !/[@.]example\.(com|net|org)$/i.test(address));

/** What a text holds that nobody may read, by its look, whatever holds the text. @param {string} text @returns {string[]} */
function secretLooks(text) {
  const parameter = [...text.matchAll(/[?&]([\w-]+)=[^&\s]/g)].map(([, name]) => name).find((name) => SECRET_FIELD.test(name));
  return [
    ...(hasTokenLook(text) ? ["something like a token"] : []),
    ...(parameter ? [`a link with "${parameter}"`] : []),
    ...(hasRealAddress(text) ? ["an address that is not made up"] : []),
  ];
}

/** The ways in which a value may be written down. @param {string} value */
const writtenAs = (value) => {
  const bytes = Buffer.from(value);
  return [value, JSON.stringify(value).slice(1, -1), encodeURIComponent(value), bytes.toString("base64").replace(/=+$/, ""), bytes.toString("base64url"), bytes.toString("hex")];
};

/** Each text in a value, with the names of the fields that lead to it. @param {unknown} value @param {string[]} [names] @returns {[string[], string][]} */
function textsIn(value, names = []) {
  if (typeof value === "string") return value ? [[names, value]] : [];
  if (Array.isArray(value)) return value.flatMap((one) => textsIn(one, names));
  if (typeof value !== "object" || value === null) return [];
  return Object.entries(value).flatMap(([name, held]) => textsIn(held, [...names, name]));
}

/** What a row holds that nobody may read, by the name of its field. @param {string} table @param {unknown} row @returns {string[]} */
function secretFields(table, row) {
  return textsIn(row).flatMap(([names, text]) => {
    const secret = names.find((name) => SECRET_FIELD.test(name) && !HARMLESS_FIELDS.includes(`${table}.${name}`));
    if (secret) return [`has a field "${secret}"`];
    return secretLooks(text).map((what) => `has ${what} in "${names.at(-1)}"`);
  });
}

/** @param {Buffer} documents of one table */
const rowsOf = (documents) => documents.toString("utf8").split("\n").filter((line) => line.trim());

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
    // Only one that is text: in a picture, any bytes can look like a token.
    if (file.startsWith("_storage/") && file !== "_storage/documents.jsonl" && isUtf8(bytes)) found.push(...secretLooks(bytes.toString("utf8")).map((what) => `${file} has ${what} in its text`));
    const table = file.endsWith("/documents.jsonl") ? file.slice(0, -"/documents.jsonl".length) : undefined;
    if (table === undefined || CONVEX_OWN.includes(table)) continue;
    const rows = rowsOf(bytes);
    if (rows.length > 0 && !KEPT.includes(table)) found.push(`${file} is of a table that may not be kept`);
    else for (const what of new Set(rows.flatMap((row) => secretFields(table, JSON.parse(row))))) found.push(`${file} ${what}`);
  }
  return found;
}

/** Which Family an export is of: its id, which an import keeps and a new start does not. @param {Uint8Array} zip @returns {string} */
function familyIn(zip) {
  const [family] = rowsOf(readZip(zip).get("family/documents.jsonl") ?? Buffer.alloc(0));
  if (!family) throw new Error("The export has no Family.");
  return JSON.parse(family)._id;
}

/**
 * Puts the export of a run in the place of the one that it started from, if there was
 * one, or throws and leaves that as it was.
 * @param {string} exported @param {string} data
 * @param {Record<string, string>} secrets as for secretsIn
 * @returns {number} how many bytes are kept
 */
export function keepExport(exported, data, secrets) {
  const zip = readFileSync(exported);
  // Without the kept Family the seed makes another one, and all tests pass on that.
  if (existsSync(data) && familyIn(zip) !== familyIn(readFileSync(data))) {
    throw new Error("The kept data did not come in: the tests ran on a Family that started anew. The file of the last run is as it was.");
  }
  const found = secretsIn(zip, secrets);
  if (found.length > 0) throw new Error(`The export may not be kept: ${found.join("; ")}. The file of the last run is as it was.`);
  mkdirSync(dirname(data), { recursive: true });
  // Beside it first: a disk that is full halfway must not cost the data of the last run.
  const beside = `${data}.new`;
  try {
    writeFileSync(beside, zip);
    renameSync(beside, data);
  } catch (error) {
    rmSync(beside, { force: true });
    throw error;
  }
  return zip.length;
}
