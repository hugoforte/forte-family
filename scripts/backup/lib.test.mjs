import { crc32, deflateRawSync } from "node:zlib";
import { describe, expect, test } from "vitest";
import {
  buildManifest,
  compareSnapshots,
  isAgeFile,
  isZip,
  newestBackupTag,
  parseRecipients,
  readZip,
  releasesToDelete,
  releaseTag,
  sha256,
  snapshotContents,
  verifyAgainstManifest,
} from "./lib.mjs";

/**
 * A ZIP file as Convex writes one: sizes and CRC only in the central
 * directory (flag bit 3), each entry's sizes and offset in a ZIP64 extra
 * field (unless `zip64` is false), deflated unless `stored`.
 * @param {Record<string, string | Buffer>} files
 * @param {{ stored?: boolean, zip64?: boolean }} [options]
 */
function makeZip(files, { stored = false, zip64 = true } = {}) {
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
    const extra = Buffer.alloc(zip64 ? 28 : 0);
    if (zip64) {
      central.writeUInt32LE(0xffffffff, 20);
      central.writeUInt32LE(0xffffffff, 24);
      central.writeUInt32LE(0xffffffff, 42);
      central.writeUInt16LE(extra.length, 30);
      extra.writeUInt16LE(0x0001, 0);
      extra.writeUInt16LE(24, 2);
      extra.writeBigUInt64LE(BigInt(data.length), 4);
      extra.writeBigUInt64LE(BigInt(body.length), 12);
      extra.writeBigUInt64LE(BigInt(offset), 20);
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
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(files).length, 8);
  end.writeUInt16LE(Object.keys(files).length, 10);
  end.writeUInt32LE(directory.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, directory, end]);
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
  test("takes age and SSH keys, skipping comments and blank lines", () => {
    const text = `# backups\n\n${SSH_KEY} laptop\r\n  # recovery\n${AGE_KEY}\n`;
    expect(parseRecipients(text)).toEqual([`${SSH_KEY} laptop`, AGE_KEY]);
  });

  test("refuses a file with no recipients", () => {
    expect(() => parseRecipients("# nothing here\n\n")).toThrow("lists no recipients");
  });

  test("refuses a line age would not take, such as a private key", () => {
    expect(() => parseRecipients(`${AGE_KEY}\nAGE-SECRET-KEY-1ABC\n`)).toThrow("entry 2 is not");
  });
});

describe("releaseTag", () => {
  test("names the backup by its UTC time to the second", () => {
    expect(releaseTag(new Date("2026-12-20T02:23:05.987Z"))).toBe("backup-2026-12-20-022305");
  });
});

describe("releasesToDelete", () => {
  const tags = [
    "backup-2026-12-18-022300",
    "backup-2026-12-20-022300",
    "backup-2026-12-19-022300",
    "backup-2026-12-20-101500",
  ];

  test("keeps the newest and returns the rest, oldest last", () => {
    expect(releasesToDelete(tags, 2)).toEqual(["backup-2026-12-19-022300", "backup-2026-12-18-022300"]);
  });

  test("returns nothing while there are no more than keep", () => {
    expect(releasesToDelete(tags, 4)).toEqual([]);
    expect(releasesToDelete(tags, 30)).toEqual([]);
  });

  test("never returns a release that is not a backup", () => {
    expect(releasesToDelete(["v1.0.0", "backup-old", "backup-2026-12-20-022300"], 1)).toEqual([]);
  });

  test("refuses to keep fewer than one", () => {
    expect(() => releasesToDelete(tags, 0)).toThrow("at least 1");
    expect(() => releasesToDelete(tags, Number.NaN)).toThrow("at least 1");
  });
});

describe("newestBackupTag", () => {
  test("picks the newest backup and ignores other tags", () => {
    expect(newestBackupTag(["backup-2026-12-19-022300", "zzz", "backup-2026-12-20-022300", ""])).toBe(
      "backup-2026-12-20-022300",
    );
    expect(newestBackupTag(["v1"])).toBeUndefined();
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
    appRepository: "example/forte-family",
    appCommit: "abc123",
    fileName,
    encrypted,
    recipients: 4,
  });

  test("records the encrypted file's size and hash, and nothing from inside it", () => {
    expect(manifest).toEqual({
      format: 1,
      createdAt: "2026-12-20T02:23:05.000Z",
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
    const plainManifest = buildManifest({ ...manifest, createdAt: new Date(), appRepository: "x", appCommit: "y", fileName, encrypted: plain, recipients: 1 });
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
