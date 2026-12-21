import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import {
  backupFileNames,
  buildManifest,
  compareSnapshots,
  deploymentOfKey,
  isAgeFile,
  isCompleteBackup,
  isZip,
  newestCompleteBackup,
  parseRecipients,
  readZip,
  refuseConnectorsOn,
  refuseDemoDeployment,
  refuseUnlessDemoDeployment,
  releasesToDelete,
  releaseTag,
  sha256,
  snapshotContents,
  verifyAgainstManifest,
} from "./lib.mjs";

/**
 * A ZIP file as Convex writes one: sizes and CRC only in the central
 * directory (flag bit 3), each entry's sizes and offset in a ZIP64 extra
 * field, deflated unless `stored`. `zip64: "offset"` puts only the offset
 * there, and `false` none; `end64` adds a ZIP64 end record and locator and
 * points the plain end record at them.
 * @param {Record<string, string | Buffer>} files
 * @param {{ stored?: boolean, zip64?: boolean | "offset", end64?: boolean }} [options]
 */
function makeZip(files, { stored = false, zip64 = true, end64 = false } = {}) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const [name, content] of Object.entries(files)) {
    const data = Buffer.isBuffer(content) ? content : Buffer.from(content);
    const body = stored ? data : deflateRawSync(data);
    const nameBytes = Buffer.from(name);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0808, 6);
    local.writeUInt16LE(stored ? 0 : 8, 8);
    local.writeUInt16LE(nameBytes.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0808, 8);
    central.writeUInt16LE(stored ? 0 : 8, 10);
    central.writeUInt32LE(crc32(data), 16);
    central.writeUInt16LE(nameBytes.length, 28);
    const extra = Buffer.alloc(zip64 === true ? 28 : zip64 === "offset" ? 12 : 0);
    if (zip64 === true) {
      central.writeUInt32LE(0xffffffff, 20);
      central.writeUInt32LE(0xffffffff, 24);
      central.writeUInt32LE(0xffffffff, 42);
      central.writeUInt16LE(extra.length, 30);
      extra.writeUInt16LE(0x0001, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(data.length), 4);
      extra.writeBigUInt64LE(BigInt(body.length), 12);
      extra.writeBigUInt64LE(BigInt(offset), 20);
    } else if (zip64 === "offset") {
      central.writeUInt32LE(body.length, 20);
      central.writeUInt32LE(data.length, 24);
      central.writeUInt32LE(0xffffffff, 42);
      central.writeUInt16LE(extra.length, 30);
      extra.writeUInt16LE(0x0001, 0);
      extra.writeUInt16LE(8, 2);
      extra.writeBigUInt64LE(BigInt(offset), 4);
    } else {
      central.writeUInt32LE(body.length, 20);
      central.writeUInt32LE(data.length, 24);
      central.writeUInt32LE(offset, 42);
    }
    locals.push(local, nameBytes, body);
    centrals.push(central, nameBytes, extra);
    offset += local.length + nameBytes.length + body.length;
  }
  const directory = Buffer.concat(centrals);
  const count = Object.keys(files).length;
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt32LE(directory.length, 12);
  if (!end64) {
    end.writeUInt16LE(count, 8);
    end.writeUInt16LE(count, 10);
    end.writeUInt32LE(offset, 16);
    return Buffer.concat([...locals, directory, end]);
  }
  end.writeUInt16LE(0xffff, 8);
  end.writeUInt16LE(0xffff, 10);
  end.writeUInt32LE(0xffffffff, 16);
  const record = Buffer.alloc(56);
  record.writeUInt32LE(0x06064b50, 0);
  record.writeBigUInt64LE(44n, 4);
  record.writeBigUInt64LE(BigInt(count), 24);
  record.writeBigUInt64LE(BigInt(count), 32);
  record.writeBigUInt64LE(BigInt(directory.length), 40);
  record.writeBigUInt64LE(BigInt(offset), 48);
  const locator = Buffer.alloc(20);
  locator.writeUInt32LE(0x07064b50, 0);
  locator.writeBigUInt64LE(BigInt(offset + directory.length), 8);
  locator.writeUInt32LE(1, 16);
  return Buffer.concat([...locals, directory, record, locator, end]);
}

/** @param {object[]} docs */
const jsonl = (docs) => docs.map((d) => JSON.stringify(d)).join("\n") + (docs.length ? "\n" : "");

// Made-up documents in the shape `convex export` writes.
const FAMILY = { _creationTime: 1797696614629.5918, _id: "jd79s5hbcvfsshyb9te09527g98md4z1", name: "The Example Family" };
const PAT = { _creationTime: 1797696614700, _id: "k17aaaaaaaaaaaaaaaaaaaaaaaaaaaa1", name: "Pat", role: "parent" };
const SAM = { _creationTime: 1797696614800, _id: "k17aaaaaaaaaaaaaaaaaaaaaaaaaaaa2", name: "Sam", role: "child" };

/** @param {Record<string, string | Buffer>} [extra] */
function exportZip(extra = {}) {
  return makeZip({
    "README.md": "# Welcome to your Convex snapshot export!\n",
    "_tables/documents.jsonl": jsonl([{ name: "family", id: 10003 }, { name: "members", id: 10001 }]),
    "family/documents.jsonl": jsonl([FAMILY]),
    "family/generated_schema.jsonl": '"uniform"\n',
    "members/documents.jsonl": jsonl([PAT, SAM]),
    "_storage/documents.jsonl": "",
    ...extra,
  });
}

// Made-up public keys: valid shapes, no one's real key.
const AGE_KEY = `age1${"q".repeat(58)}`;
const SSH_KEY = "ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExampleExampl";

describe("parseRecipients", () => {
  test("takes age and SSH keys, skipping comments and empty lines, with LF or CRLF", () => {
    const text = `# backups\n\n${SSH_KEY} laptop\r\n# recovery\r\n${AGE_KEY}\n`;
    expect(parseRecipients(text)).toEqual([`${SSH_KEY} laptop`, AGE_KEY]);
  });

  test("refuses a file with no recipients", () => {
    expect(() => parseRecipients("# nothing here\n\n")).toThrow("lists no recipients");
  });

  test("refuses a line age would not take, such as a private key", () => {
    expect(() => parseRecipients(`${AGE_KEY}\nAGE-SECRET-KEY-1ABC\n`)).toThrow("line 2 is not");
  });

  // Each of these makes age 1.3 fail with "malformed recipient".
  test.each([
    ["an indented comment", `  # recovery\n${AGE_KEY}\n`],
    ["a comment after an age key", `${AGE_KEY} # recovery\n`],
    ["a leading space", ` ${AGE_KEY}\n`],
    ["a trailing space", `${AGE_KEY} \n`],
    ["a line of only whitespace", `\t\n${AGE_KEY}\n`],
  ])("refuses %s, as age does", (_name, text) => {
    expect(() => parseRecipients(text)).toThrow("is not");
  });
});

describe("releaseTag", () => {
  test("names the backup by its UTC time to the second", () => {
    expect(releaseTag(new Date("2026-12-20T02:23:05.987Z"))).toBe("backup-2026-12-20-022305");
  });
});

/** A backup release as the GitHub API lists it. @param {string} tag @param {boolean} [complete] */
function release(tag, complete = true) {
  const { fileName, manifestName } = backupFileNames(tag);
  return { tag, assets: complete ? [fileName, manifestName] : [manifestName] };
}

describe("isCompleteBackup", () => {
  test("is true only for a backup tag holding both of its files", () => {
    expect(isCompleteBackup(release("backup-2026-12-20-022300"))).toBe(true);
    expect(isCompleteBackup(release("backup-2026-12-20-022300", false))).toBe(false);
    expect(isCompleteBackup({ tag: "v1", assets: [] })).toBe(false);
  });
});

describe("releasesToDelete", () => {
  const releases = [
    release("backup-2026-12-18-022300"),
    release("backup-2026-12-20-022300"),
    release("backup-2026-12-19-022300"),
    release("backup-2026-12-20-101500"),
  ];

  test("keeps the newest complete backups and returns the rest, oldest last", () => {
    expect(releasesToDelete(releases, 2)).toEqual(["backup-2026-12-19-022300", "backup-2026-12-18-022300"]);
  });

  test("returns nothing while there are no more than keep", () => {
    expect(releasesToDelete(releases, 4)).toEqual([]);
    expect(releasesToDelete(releases, 30)).toEqual([]);
  });

  test("never returns a release that is not a backup", () => {
    expect(releasesToDelete([{ tag: "v1.0.0", assets: [] }, { tag: "backup-old", assets: [] }, release("backup-2026-12-20-022300")], 1)).toEqual([]);
  });

  test("does not count an incomplete backup as kept, and deletes it once a newer complete one exists", () => {
    const withBroken = [...releases, release("backup-2026-12-19-120000", false)];
    expect(releasesToDelete(withBroken, 3)).toEqual(["backup-2026-12-19-120000", "backup-2026-12-18-022300"]);
  });

  test("keeps an incomplete backup newer than every complete one", () => {
    expect(releasesToDelete([release("backup-2026-12-18-022300"), release("backup-2026-12-21-000000", false)], 1)).toEqual([]);
  });

  test("refuses to keep fewer than one", () => {
    expect(() => releasesToDelete(releases, 0)).toThrow("at least 1");
    expect(() => releasesToDelete(releases, Number.NaN)).toThrow("at least 1");
  });
});

describe("newestCompleteBackup", () => {
  test("picks the newest backup that holds both files, ignoring other tags", () => {
    expect(
      newestCompleteBackup([
        release("backup-2026-12-19-022300"),
        { tag: "zzz", assets: [] },
        release("backup-2026-12-20-022300"),
        release("backup-2026-12-21-022300", false),
      ]),
    ).toBe("backup-2026-12-20-022300");
    expect(newestCompleteBackup([{ tag: "v1", assets: [] }])).toBeUndefined();
  });
});

describe("deploymentOfKey", () => {
  test("names the deployment a deploy key belongs to, never the secret part", () => {
    expect(deploymentOfKey("prod:happy-otter-123|eyJ2MiI6Im1hZGUtdXAifQ==")).toBe("prod:happy-otter-123");
    expect(deploymentOfKey("dev:brave-fox-1|secret")).toBe("dev:brave-fox-1");
    expect(deploymentOfKey("no-separator-secret")).toBe("unknown");
  });
});

describe("refuseDemoDeployment / refuseUnlessDemoDeployment", () => {
  test("the backup uploads only from a deployment without ALLOW_DEMO_SEED, as production is", () => {
    expect(() => refuseDemoDeployment("prod", "")).not.toThrow();
    expect(() => refuseDemoDeployment("dev", "true")).toThrow("ALLOW_DEMO_SEED");
  });

  test("the drill targets only a deployment with ALLOW_DEMO_SEED true, as dev and previews are", () => {
    expect(() => refuseUnlessDemoDeployment("dev", "true")).not.toThrow();
    expect(() => refuseUnlessDemoDeployment("happy-otter-123", "")).toThrow("may be production");
    expect(() => refuseUnlessDemoDeployment("happy-otter-123", "false")).toThrow("may be production");
    expect(() => refuseUnlessDemoDeployment("prod", "true")).toThrow("never targets production");
  });

  test("the drill targets only a deployment that polls no Connections", () => {
    expect(() => refuseConnectorsOn("dev", "")).not.toThrow();
    expect(() => refuseConnectorsOn("dev", "\n")).not.toThrow();
    expect(() => refuseConnectorsOn("dev", "tonal")).toThrow("Unset it on dev first");
  });
});

describe("file checks", () => {
  test("recognizes ZIP and age files", () => {
    expect(isZip(Buffer.from("PK\u0003\u0004rest", "latin1"))).toBe(true);
    expect(isZip(Buffer.from("PK\u0005\u0006", "latin1"))).toBe(true);
    expect(isZip(Buffer.from("not a zip"))).toBe(false);
    expect(isAgeFile(Buffer.from("age-encryption.org/v1\n-> X25519 ..."))).toBe(true);
    expect(isAgeFile(Buffer.from("PK\u0003\u0004"))).toBe(false);
  });
});

describe("manifest", () => {
  const encrypted = Buffer.from("age-encryption.org/v1\n-> X25519 made-up body");
  const fileName = "forte-family-backup-2026-12-20-022305.zip.age";
  const manifest = buildManifest({
    createdAt: new Date("2026-12-20T02:23:05Z"),
    deployment: "prod:happy-otter-123",
    appRepository: "example/forte-family",
    appCommit: "abc123",
    fileName,
    encrypted,
    recipients: 4,
  });

  test("records where it came from and the encrypted file's size and hash, and nothing from inside it", () => {
    expect(manifest).toEqual({
      format: 1,
      createdAt: "2026-12-20T02:23:05.000Z",
      deployment: "prod:happy-otter-123",
      app: { repository: "example/forte-family", commit: "abc123" },
      file: { name: fileName, size: encrypted.length, sha256: sha256(encrypted) },
      recipients: 4,
    });
  });

  test("accepts the file it describes", () => {
    expect(() => verifyAgainstManifest(manifest, fileName, encrypted)).not.toThrow();
  });

  test("refuses a changed, cut short or different file", () => {
    const changed = Buffer.from(encrypted);
    changed[changed.length - 1] ^= 1;
    expect(() => verifyAgainstManifest(manifest, fileName, changed)).toThrow("SHA-256");
    expect(() => verifyAgainstManifest(manifest, fileName, encrypted.subarray(0, 10))).toThrow("bytes");
    expect(() => verifyAgainstManifest(manifest, "other.zip.age", encrypted)).toThrow("describes");
    expect(() => verifyAgainstManifest({ ...manifest, format: 2 }, fileName, encrypted)).toThrow("format");
  });

  test("refuses a manifest that is not an object", () => {
    expect(() => verifyAgainstManifest(null, fileName, encrypted)).toThrow("format");
  });

  test("refuses a file that matches but is not encrypted", () => {
    const plain = Buffer.from("PK\u0003\u0004 plaintext", "latin1");
    const plainManifest = buildManifest({ createdAt: new Date(), deployment: "prod", appRepository: "x", appCommit: "y", fileName, encrypted: plain, recipients: 1 });
    expect(() => verifyAgainstManifest(plainManifest, fileName, plain)).toThrow("not an age-encrypted file");
  });
});

describe("readZip", () => {
  test("reads deflated and stored entries whose sizes are only in the central directory, with or without ZIP64 fields", () => {
    for (const stored of [false, true]) {
      for (const zip64 of [true, false]) {
        const files = readZip(makeZip({ "a/documents.jsonl": "line\n".repeat(50), "empty.txt": "" }, { stored, zip64 }));
        expect([...files.keys()]).toEqual(["a/documents.jsonl", "empty.txt"]);
        expect(files.get("a/documents.jsonl")?.toString()).toBe("line\n".repeat(50));
        expect(files.get("empty.txt")?.length).toBe(0);
      }
    }
  });

  test("reads entries with only some fields in ZIP64, a ZIP64 end record, and skips folder entries", () => {
    const content = { "a/": "", "a/documents.jsonl": "one\n", "b/documents.jsonl": "two\n" };
    for (const options of [{ zip64: /** @type {const} */ ("offset") }, { end64: true }, { zip64: false, end64: true }]) {
      const files = readZip(makeZip(content, options));
      expect([...files.keys()]).toEqual(["a/documents.jsonl", "b/documents.jsonl"]);
      expect(files.get("b/documents.jsonl")?.toString()).toBe("two\n");
    }
  });

  test("refuses a file that is not a ZIP", () => {
    expect(() => readZip(Buffer.from("age-encryption.org/v1 and more bytes than an end record"))).toThrow("not a ZIP");
  });

  test("refuses an entry whose CRC does not match", () => {
    const zip = makeZip({ "a.txt": "hello" }, { stored: true });
    zip[30 + "a.txt".length] ^= 1; // first byte of the stored data
    expect(() => readZip(zip)).toThrow("CRC");
  });

  test("refuses a ZIP64 entry whose extra field is missing", () => {
    const zip = makeZip({ "a.txt": "hello" });
    const central = zip.length - 22 - (46 + "a.txt".length + 28);
    zip.writeUInt16LE(0x9999, central + 46 + "a.txt".length); // the extra field's id
    expect(() => readZip(zip)).toThrow("ZIP64");
  });
});

describe("snapshotContents", () => {
  test("reads each table's documents and each stored file's hash, skipping metadata", () => {
    const file = Buffer.from("made-up file bytes");
    const contents = snapshotContents(readZip(exportZip({ "_storage/kg2abc": file })));
    expect([...contents.tables.keys()].sort()).toEqual(["_storage", "family", "members"]);
    expect(contents.tables.get("members")?.size).toBe(2);
    expect(contents.tables.get("_storage")?.size).toBe(0);
    expect(contents.files).toEqual(new Map([["_storage/kg2abc", sha256(file)]]));
  });

  test("refuses a document line that is not JSON or has no _id", () => {
    expect(() => snapshotContents(readZip(exportZip({ "members/documents.jsonl": "{not json\n" })))).toThrow("members/documents.jsonl line 1");
    expect(() => snapshotContents(readZip(exportZip({ "members/documents.jsonl": '{"name":"x"}\n' })))).toThrow("no _id");
  });

  test("reads component tables under their path", () => {
    const contents = snapshotContents(readZip(exportZip({ "_components/workos/users/documents.jsonl": jsonl([PAT]) })));
    expect(contents.tables.get("_components/workos/users")?.size).toBe(1);
  });

  test("lists entries it does not recognize, so a changed export format cannot pass unseen", () => {
    expect(snapshotContents(readZip(exportZip())).unrecognized).toEqual([]);
    expect(snapshotContents(readZip(exportZip({ "members/documents.json": "[]" }))).unrecognized).toEqual(["members/documents.json"]);
  });

  test("counts documents across tables", () => {
    expect(snapshotContents(readZip(exportZip())).documents).toBe(3);
  });
});

describe("compareSnapshots", () => {
  const backup = snapshotContents(readZip(exportZip()));

  test("finds nothing between a backup and a faithful restore, whatever the key order", () => {
    const reordered = { name: PAT.name, role: PAT.role, _id: PAT._id, _creationTime: PAT._creationTime };
    const restored = snapshotContents(readZip(exportZip({ "members/documents.jsonl": jsonl([SAM, reordered]) })));
    expect(compareSnapshots(backup, restored)).toEqual([]);
  });

  test("treats an empty table and a missing one alike", () => {
    const restored = snapshotContents(readZip(exportZip({ "pantry/documents.jsonl": "" })));
    expect(compareSnapshots(backup, restored)).toEqual([]);
  });

  test("names a missing, an extra and a changed document", () => {
    const changedSam = { ...SAM, role: "parent" };
    const extra = { ...PAT, _id: "k17aaaaaaaaaaaaaaaaaaaaaaaaaaaa3" };
    const restored = snapshotContents(readZip(exportZip({ "members/documents.jsonl": jsonl([changedSam, extra]) })));
    expect(compareSnapshots(backup, restored)).toEqual([
      `members: ${PAT._id} is missing`,
      `members: ${SAM._id} differs`,
      `members: ${extra._id} is extra`,
    ]);
  });

  test("names a table that is missing or extra", () => {
    const noFamily = snapshotContents(readZip(exportZip({ "family/documents.jsonl": "" })));
    expect(compareSnapshots(backup, noFamily)).toEqual(["family: 1 documents missing"]);
    expect(compareSnapshots(noFamily, backup)).toEqual(["family: 1 documents extra"]);
  });

  test("names a stored file that is missing or changed", () => {
    const withFile = snapshotContents(readZip(exportZip({ "_storage/kg2abc": Buffer.from("one") })));
    const changed = snapshotContents(readZip(exportZip({ "_storage/kg2abc": Buffer.from("two") })));
    expect(compareSnapshots(withFile, backup)).toEqual(["_storage/kg2abc is missing"]);
    expect(compareSnapshots(withFile, changed)).toEqual(["_storage/kg2abc differs"]);
    expect(compareSnapshots(backup, withFile)).toEqual(["_storage/kg2abc is extra"]);
  });
});
