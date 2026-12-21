// @ts-check
// The parts of the backup and the restore that decide things, kept free of
// side effects so they can be tested without Convex, age or GitHub.
import { createHash } from "node:crypto";
import { crc32, inflateRawSync } from "node:zlib";

/** GitHub refuses a release asset of 2 GiB or more. */
export const MAX_ASSET_BYTES = 2 * 1024 ** 3;

/** Release tags the backup makes, and the only ones the pruning may delete. */
export const TAG_PATTERN = /^backup-\d{4}-\d{2}-\d{2}-\d{6}$/;

// age takes an SSH key with a comment after it, but nothing after an age key,
// and no space before either.
const RECIPIENT_PATTERN = /^(age1[0-9a-z]{58}|(ssh-ed25519|ssh-rsa) [A-Za-z0-9+/=]+( .*)?)$/;

/**
 * The age recipients in a recipients.txt, read by age's own rules: one per
 * line, LF or CRLF; a line that is empty or starts with `#` is skipped, and
 * any other line must be a key with no space before it. Throws on an empty
 * list or a line age would refuse, so a broken file stops the backup before
 * anything is exported.
 * @param {string} text
 * @returns {string[]}
 */
export function parseRecipients(text) {
  /** @type {string[]} */
  const recipients = [];
  text.split("\n").forEach((raw, i) => {
    const line = raw.endsWith("\r") ? raw.slice(0, -1) : raw;
    if (line === "" || line.startsWith("#")) return;
    if (!RECIPIENT_PATTERN.test(line)) {
      throw new Error(`recipients.txt line ${i + 1} is not an age, ssh-ed25519 or ssh-rsa public key as age reads one: "${line.slice(0, 24)}…"`);
    }
    recipients.push(line);
  });
  if (recipients.length === 0) throw new Error("recipients.txt lists no recipients");
  return recipients;
}

/**
 * The deployment a Convex deploy key belongs to (`prod:happy-otter-123`):
 * the part before `|`, which is not secret.
 * @param {string} key
 */
export function deploymentOfKey(key) {
  const at = key.indexOf("|");
  return at > 0 ? key.slice(0, at) : "unknown";
}

/**
 * The backup uploads only from a deployment without `ALLOW_DEMO_SEED=true`:
 * dev and previews have it, production never does, so a dev backup can never
 * become the newest "production" backup or prune the real ones.
 * @param {string} deployment
 * @param {string} allowDemoSeed  the deployment's ALLOW_DEMO_SEED, "" when unset
 */
export function refuseDemoDeployment(deployment, allowDemoSeed) {
  if (allowDemoSeed === "true") {
    throw new Error(`${deployment} has ALLOW_DEMO_SEED=true, so it is a dev or preview deployment: its backup is not uploaded. Use --no-upload.`);
  }
}

/**
 * The drill replaces its target's data, so it targets only a deployment with
 * `ALLOW_DEMO_SEED=true`, which production never has.
 * @param {string} deployment
 * @param {string} allowDemoSeed  the deployment's ALLOW_DEMO_SEED, "" when unset
 */
export function refuseUnlessDemoDeployment(deployment, allowDemoSeed) {
  if (/^(prod|production)$/i.test(deployment)) throw new Error("The drill never targets production");
  if (allowDemoSeed !== "true") {
    throw new Error(`${deployment} has ALLOW_DEMO_SEED=${JSON.stringify(allowDemoSeed)}, not "true": only dev and preview deployments do, so this may be production. Not touching it.`);
  }
}

/**
 * The drill compares the restored data with the Backup, so the target must not
 * poll Connections, which changes them, while it runs.
 * @param {string} deployment
 * @param {string} connectors the target's CONNECTORS
 */
export function refuseConnectorsOn(deployment, connectors) {
  if (connectors.trim() !== "") {
    throw new Error(`${deployment} has CONNECTORS=${JSON.stringify(connectors)}: its polls would change the restored Connections during the compare. Unset it on ${deployment} first.`);
  }
}

/** The names of a backup's two release files. @param {string} tag */
export function backupFileNames(tag) {
  return { fileName: `forte-family-${tag}.zip.age`, manifestName: `forte-family-${tag}.manifest.json` };
}

/** @typedef {{ tag: string, assets: string[] }} Release */

/**
 * A backup release that holds both its files. A run that failed part-way can
 * leave one without; it is no backup.
 * @param {Release} release
 */
export function isCompleteBackup(release) {
  if (!TAG_PATTERN.test(release.tag)) return false;
  const { fileName, manifestName } = backupFileNames(release.tag);
  return release.assets.includes(fileName) && release.assets.includes(manifestName);
}

/**
 * The release tag for a backup taken at `date`, in UTC to the second.
 * @param {Date} date
 */
export function releaseTag(date) {
  const iso = date.toISOString(); // 2026-12-20T02:23:05.123Z
  return `backup-${iso.slice(0, 10)}-${iso.slice(11, 19).replaceAll(":", "")}`;
}

/**
 * The backup releases to delete so that the newest `keep` complete backups
 * remain, newest first. An incomplete backup does not count as kept; it is
 * deleted once a complete backup newer than it exists. A release that is not
 * a backup is never returned.
 * @param {Release[]} releases
 * @param {number} keep
 */
export function releasesToDelete(releases, keep) {
  if (!Number.isInteger(keep) || keep < 1) throw new Error(`keep must be a whole number of at least 1, got ${keep}`);
  const backups = releases.filter((r) => TAG_PATTERN.test(r.tag)).sort((a, b) => b.tag.localeCompare(a.tag));
  const newestComplete = backups.find(isCompleteBackup)?.tag;
  let kept = 0;
  return backups
    .filter((r) => {
      if (isCompleteBackup(r)) return ++kept > keep;
      return newestComplete !== undefined && r.tag < newestComplete;
    })
    .map((r) => r.tag);
}

/**
 * The newest complete backup's tag, or undefined when there is none.
 * @param {Release[]} releases
 */
export function newestCompleteBackup(releases) {
  return releases
    .filter(isCompleteBackup)
    .map((r) => r.tag)
    .sort()
    .at(-1);
}

/** @param {Uint8Array} bytes */
export function sha256(bytes) {
  return createHash("sha256").update(bytes).digest("hex");
}

/**
 * A ZIP file starts with a local file header, or with the end-of-directory
 * record when it is empty.
 * @param {Uint8Array} bytes
 */
export function isZip(bytes) {
  const magic = Buffer.from(bytes.subarray(0, 4)).toString("hex");
  return magic === "504b0304" || magic === "504b0506";
}

/** @param {Uint8Array} bytes */
export function isAgeFile(bytes) {
  return Buffer.from(bytes.subarray(0, 21)).toString("latin1") === "age-encryption.org/v1";
}

/**
 * The manifest stored beside each encrypted export. It is not encrypted, so
 * it names nothing inside the export: only the deployment it came from, which
 * app code took it and the encrypted file's size and hash, which the restore
 * checks.
 * @param {{ createdAt: Date, deployment: string, appRepository: string, appCommit: string, fileName: string, encrypted: Uint8Array, recipients: number }} input
 */
export function buildManifest({ createdAt, deployment, appRepository, appCommit, fileName, encrypted, recipients }) {
  return {
    format: 1,
    createdAt: createdAt.toISOString(),
    deployment,
    app: { repository: appRepository, commit: appCommit },
    file: { name: fileName, size: encrypted.length, sha256: sha256(encrypted) },
    recipients,
  };
}

/**
 * Throws unless `encrypted` is the file the manifest describes.
 * @param {unknown} manifest
 * @param {string} fileName
 * @param {Uint8Array} encrypted
 */
export function verifyAgainstManifest(manifest, fileName, encrypted) {
  const m = /** @type {any} */ (manifest);
  if (m?.format !== 1) throw new Error(`Unknown manifest format ${JSON.stringify(m?.format)}`);
  if (m.file?.name !== fileName) throw new Error(`Manifest describes ${m.file?.name}, not ${fileName}`);
  if (m.file.size !== encrypted.length) throw new Error(`${fileName} is ${encrypted.length} bytes; the manifest says ${m.file.size}`);
  const actual = sha256(encrypted);
  if (m.file.sha256 !== actual) throw new Error(`${fileName} has SHA-256 ${actual}; the manifest says ${m.file.sha256}`);
  if (!isAgeFile(encrypted)) throw new Error(`${fileName} is not an age-encrypted file`);
}

/**
 * The entries of a ZIP file, by name, read through its central directory, so
 * entries whose sizes follow their data (as Convex writes them) are read
 * correctly. Handles stored and deflated entries, ZIP64 fields (Convex
 * writes them for every entry) and checks each CRC.
 * @param {Uint8Array} bytes
 * @returns {Map<string, Buffer>}
 */
export function readZip(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 0xffff); i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error("not a ZIP file: no end of central directory record");
  let count = buf.readUInt16LE(end + 10);
  let pos = buf.readUInt32LE(end + 16);
  if (count === 0xffff || pos === 0xffffffff) {
    // The ZIP64 end record's locator sits just before the end record.
    const locator = end - 20;
    if (locator < 0 || buf.readUInt32LE(locator) !== 0x07064b50) throw new Error("ZIP64 end record locator is missing");
    const end64 = Number(buf.readBigUInt64LE(locator + 8));
    if (buf.readUInt32LE(end64) !== 0x06064b50) throw new Error("ZIP64 end record is damaged");
    count = Number(buf.readBigUInt64LE(end64 + 32));
    pos = Number(buf.readBigUInt64LE(end64 + 48));
  }
  if (pos > end) throw new Error("not a ZIP file: the central directory lies outside the file");

  /** @type {Map<string, Buffer>} */
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) throw new Error(`ZIP central directory entry ${n + 1} is damaged`);
    const method = buf.readUInt16LE(pos + 10);
    const crc = buf.readUInt32LE(pos + 16);
    let compressedSize = buf.readUInt32LE(pos + 20);
    let size = buf.readUInt32LE(pos + 24);
    const nameLength = buf.readUInt16LE(pos + 28);
    const extraLength = buf.readUInt16LE(pos + 30);
    const commentLength = buf.readUInt16LE(pos + 32);
    let localOffset = buf.readUInt32LE(pos + 42);
    const name = buf.toString("utf8", pos + 46, pos + 46 + nameLength);
    const extra = buf.subarray(pos + 46 + nameLength, pos + 46 + nameLength + extraLength);
    pos += 46 + nameLength + extraLength + commentLength;

    // A field set to 0xffffffff is in the ZIP64 extra field (id 1), in this
    // order, and only the fields so marked are there.
    if (size === 0xffffffff || compressedSize === 0xffffffff || localOffset === 0xffffffff) {
      let field = -1;
      for (let i = 0; i + 4 <= extra.length; i += 4 + extra.readUInt16LE(i + 2)) {
        if (extra.readUInt16LE(i) === 0x0001) {
          field = i + 4;
          break;
        }
      }
      if (field < 0) throw new Error(`ZIP entry ${name} has ZIP64 sizes but no ZIP64 extra field`);
      const next = () => {
        const value = Number(extra.readBigUInt64LE(field));
        field += 8;
        return value;
      };
      if (size === 0xffffffff) size = next();
      if (compressedSize === 0xffffffff) compressedSize = next();
      if (localOffset === 0xffffffff) localOffset = next();
    }
    if (name.endsWith("/")) continue;

    if (buf.readUInt32LE(localOffset) !== 0x04034b50) throw new Error(`ZIP entry ${name} has no local header`);
    const start = localOffset + 30 + buf.readUInt16LE(localOffset + 26) + buf.readUInt16LE(localOffset + 28);
    const raw = buf.subarray(start, start + compressedSize);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw);
    else throw new Error(`ZIP entry ${name} uses compression method ${method}, which is not supported`);
    if (data.length !== size) throw new Error(`ZIP entry ${name} is ${data.length} bytes; its header says ${size}`);
    if (crc32(data) >>> 0 !== crc) throw new Error(`ZIP entry ${name} fails its CRC check`);
    files.set(name, data);
  }
  return files;
}

/**
 * @typedef {{ tables: Map<string, Map<string, string>>, files: Map<string, string>, documents: number, unrecognized: string[] }} Snapshot
 * Each table's documents as canonical JSON by `_id`, each stored file's
 * SHA-256 by its path in the export, the number of documents, and the
 * entries that are none of these nor known metadata.
 */

/** @param {unknown} value @returns {unknown} */
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.keys(value)
        .sort()
        .map((k) => [k, sortKeys(/** @type {Record<string, unknown>} */ (value)[k])]),
    );
  }
  return value;
}

/**
 * What a `convex export` ZIP holds, in a form two exports can be compared in.
 * A table is a folder with a documents.jsonl (component tables keep their
 * `_components/...` path); `_tables`, the README and the generated schemas
 * describe the export rather than the data, and are left out. Anything else
 * is listed as unrecognized, so a change in the export's format shows up
 * instead of two empty snapshots comparing equal.
 * @param {Map<string, Buffer>} entries
 * @returns {Snapshot}
 */
export function snapshotContents(entries) {
  /** @type {Snapshot} */
  const snapshot = { tables: new Map(), files: new Map(), documents: 0, unrecognized: [] };
  for (const [name, data] of entries) {
    if (name === "README.md" || name.endsWith("/generated_schema.jsonl")) continue;
    if (name.endsWith("/documents.jsonl")) {
      const table = name.slice(0, -"/documents.jsonl".length);
      if (table === "_tables" || table.endsWith("/_tables")) continue;
      /** @type {Map<string, string>} */
      const docs = new Map();
      data
        .toString("utf8")
        .split("\n")
        .forEach((line, i) => {
          if (line.trim() === "") return;
          let doc;
          try {
            doc = JSON.parse(line);
          } catch {
            throw new Error(`${name} line ${i + 1} is not JSON`);
          }
          if (typeof doc?._id !== "string") throw new Error(`${name} line ${i + 1} has no _id`);
          docs.set(doc._id, JSON.stringify(sortKeys(doc)));
        });
      snapshot.tables.set(table, docs);
      snapshot.documents += docs.size;
    } else if (/(^|\/)_storage\/[^/]+$/.test(name)) {
      snapshot.files.set(name, sha256(data));
    } else {
      snapshot.unrecognized.push(name);
    }
  }
  return snapshot;
}

/**
 * Every difference between the backup and what a deployment holds after
 * importing it; empty when the restore is faithful. A table with no
 * documents counts the same as one that is absent.
 * @param {Snapshot} expected
 * @param {Snapshot} actual
 * @returns {string[]}
 */
export function compareSnapshots(expected, actual) {
  /** @type {string[]} */
  const differences = [];
  const tables = [...new Set([...expected.tables.keys(), ...actual.tables.keys()])].sort();
  for (const table of tables) {
    const want = expected.tables.get(table) ?? new Map();
    const have = actual.tables.get(table) ?? new Map();
    if (want.size > 0 && have.size === 0) {
      differences.push(`${table}: ${want.size} documents missing`);
      continue;
    }
    if (have.size > 0 && want.size === 0) {
      differences.push(`${table}: ${have.size} documents extra`);
      continue;
    }
    for (const id of [...want.keys()].sort()) {
      if (!have.has(id)) differences.push(`${table}: ${id} is missing`);
      else if (have.get(id) !== want.get(id)) differences.push(`${table}: ${id} differs`);
    }
    for (const id of [...have.keys()].sort()) {
      if (!want.has(id)) differences.push(`${table}: ${id} is extra`);
    }
  }
  for (const path of [...new Set([...expected.files.keys(), ...actual.files.keys()])].sort()) {
    if (!actual.files.has(path)) differences.push(`${path} is missing`);
    else if (!expected.files.has(path)) differences.push(`${path} is extra`);
    else if (actual.files.get(path) !== expected.files.get(path)) differences.push(`${path} differs`);
  }
  return differences;
}
