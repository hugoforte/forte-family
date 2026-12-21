import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { COPY_PREFIX, copyScript, currentUserSid, plannerDataDir, privateFolder, runCopy, staleCopies } from "./planner-copy.mjs";

// The Arguments line of the planner's task as schtasks /xml prints it.
const TASK = `<?xml version="1.0" encoding="UTF-16"?>
<Task><Actions Context="Author"><Exec><Command>cmd.exe</Command>
<Arguments>/d /c ""D:\\YuvomiModules\\node\\node.exe" --env-file="D:\\YuvomiModules\\yuvomi-modules.env" bin\\yuvomi-modules.mjs serve --port 3071 --data "D:\\Yuvomi Modules\\data" &gt;&gt; "D:\\YuvomiModules\\logs\\yuvomi-modules.log" 2&gt;&amp;1"</Arguments>
</Exec></Actions></Task>`;

// The copy as the elevated run makes it, but without backup mode, which needs
// the Administrators' backup right.
const plainCopy = (/** @type {string} */ source, /** @type {string} */ dest) => copyScript(source, dest, { backup: false });
const onWindows = it.runIf(process.platform === "win32");

/** @type {string | undefined} */
let dir;
/** @type {import("node:child_process").ChildProcess | undefined} */
let writer;
afterEach(() => {
  writer?.kill();
  writer = undefined;
  if (dir) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  dir = undefined;
});

/** A folder with a planner database of 3 rows still in its log, open. */
function liveDatabase(/** @type {string} */ root, name = "data") {
  const live = join(root, name);
  mkdirSync(live);
  const db = new DatabaseSync(join(live, "training.db"));
  db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1), (2), (3);");
  return { live, db };
}

/** @param {string} copy */
function rowsIn(copy) {
  const db = new DatabaseSync(join(copy, "training.db"), { readOnly: true });
  try {
    return db.prepare("SELECT COUNT(*) AS n FROM t").get();
  } finally {
    db.close();
  }
}

describe("the planner's data copy", () => {
  it("finds the planner's data folder in its scheduled task, and says when the task names none", () => {
    expect(plannerDataDir(TASK)).toBe("D:\\Yuvomi Modules\\data");
    expect(plannerDataDir("<Arguments>serve --data D:\\data</Arguments>")).toBe("D:\\data");
    expect(plannerDataDir('<Arguments>/c ""node.exe" serve --data D:\\data"</Arguments>')).toBe("D:\\data");
    expect(plannerDataDir("<Arguments>serve --data=D:\\data</Arguments>")).toBe("D:\\data");
    // Only the option itself, not the same text inside another argument.
    expect(plannerDataDir('<Arguments>/d /c ""D:\\--data=archive\\node.exe" serve --data "D:\\Planner\\data""</Arguments>')).toBe("D:\\Planner\\data");
    expect(() => plannerDataDir("<Arguments>serve --port 3071</Arguments>")).toThrow('The planner\'s task "Yuvomi Modules" starts it without --data');
  });

  it("reads past the folder's permissions only when elevated", () => {
    expect(copyScript("D:\\data", "C:\\copy")).toContain(" /B ");
    expect(copyScript("D:\\data", "C:\\copy", { backup: false })).not.toContain(" /B ");
  });

  it("takes as left behind only copies older than any run still going", () => {
    const now = Date.UTC(2026, 11, 21, 12);
    const names = [`${COPY_PREFIX}${now - 2 * 60 * 60 * 1000}`, `${COPY_PREFIX}${now - 60 * 1000}`, `${COPY_PREFIX}${now}`, `${COPY_PREFIX}soon`, "other-folder"];
    expect(staleCopies(names, now)).toEqual([names[0]]);
  });

  onWindows("makes the copy's folder the caller's alone before anything is copied into it", () => {
    const root = (dir = mkdtempSync(join(tmpdir(), "planner-copy-")));
    const copy = join(root, "copy");
    mkdirSync(copy);
    const sid = currentUserSid();
    expect(sid).toMatch(/^S-1-5-21-[\d-]+$/);
    privateFolder(copy, sid);
    const acl = spawnSync("icacls", [copy], { encoding: "utf8" }).stdout;
    const entries = acl.split(/\r?\n/).map((l) => l.replace(copy, "").trim()).filter((l) => l.includes(":("));
    expect(entries.some((e) => e.includes("(I)"))).toBe(false);
    expect(entries.length).toBe(3);
    expect(acl).toContain("NT AUTHORITY\\SYSTEM:(OI)(CI)(F)");
    expect(acl).toContain("BUILTIN\\Administrators:(OI)(CI)(F)");
    const { live, db } = liveDatabase(root);
    db.close();
    runCopy(plainCopy(live, copy), copy, { elevate: false });
    expect(rowsIn(copy)).toEqual({ n: 3 });
  }, 60_000);

  onWindows("copies a live database and its log, not its index, so the export reads every row", () => {
    const root = (dir = mkdtempSync(join(tmpdir(), "planner-copy-")));
    const { live, db } = liveDatabase(root);
    const copy = join(root, "copy");
    mkdirSync(copy);
    try {
      runCopy(plainCopy(live, copy), copy, { elevate: false });
    } finally {
      db.close();
    }
    expect(readdirSync(copy).sort()).toEqual(["training.db", "training.db-wal"]);
    expect(rowsIn(copy)).toEqual({ n: 3 });
  }, 60_000);

  onWindows("copies from and into folders whose names PowerShell would read as code", () => {
    const root = (dir = mkdtempSync(join(tmpdir(), "planner-copy-")));
    const { live, db } = liveDatabase(root, "O'Brien’s $env `data` [1]");
    db.close();
    const copy = join(root, "Sam’s ‘copy’ $x");
    mkdirSync(copy);
    runCopy(plainCopy(live, copy), copy, { elevate: false });
    expect(rowsIn(copy)).toEqual({ n: 3 });
  }, 60_000);

  onWindows("refuses a copy while the planner keeps writing, rather than a database and log from different moments", async () => {
    const root = (dir = mkdtempSync(join(tmpdir(), "planner-copy-")));
    const { live, db } = liveDatabase(root);
    db.close();
    const copy = join(root, "copy");
    mkdirSync(copy);
    // Holds the database open and writes to it, as the planner does.
    const script = `const { DatabaseSync } = require("node:sqlite");
      const db = new DatabaseSync(process.argv[1]);
      db.exec("PRAGMA journal_mode = WAL");
      setInterval(() => db.exec("INSERT INTO t VALUES (4)"), 20);
      console.log("ready");`;
    writer = spawn(process.execPath, ["-e", script, join(live, "training.db")], { stdio: ["ignore", "pipe", "inherit"] });
    await new Promise((ready) => writer?.stdout?.once("data", ready));
    expect(() => runCopy(plainCopy(live, copy), copy, { elevate: false })).toThrow("The planner kept writing to training.db while it was copied");
    expect(existsSync(join(copy, "training.db"))).toBe(false);
  }, 60_000);

  onWindows("says why a copy failed, and what it found missing", () => {
    const root = (dir = mkdtempSync(join(tmpdir(), "planner-copy-")));
    const copy = join(root, "copy");
    mkdirSync(copy);
    expect(() => runCopy(plainCopy(join(root, "Hämtade filer"), copy), copy, { elevate: false })).toThrow(/Copying the planner's training.db failed: robocopy could not copy from .*Hämtade filer/);
    const empty = join(root, "empty");
    mkdirSync(empty);
    rmSync(join(copy, "copy-error.txt"), { force: true });
    expect(() => runCopy(plainCopy(empty, copy), copy, { elevate: false })).toThrow("The copy has no training.db");
    expect(existsSync(join(copy, "training.db"))).toBe(false);
  }, 60_000);

  it("never raises the Windows prompt from a test", () => {
    expect(() => runCopy(plainCopy("C:\\none", "C:\\none"), "C:\\none")).toThrow("A test would have raised the Windows prompt");
  });

  // The elevated branch with the elevation mocked: a verb that asks nothing.
  // RunAs takes the same path once the prompt is allowed.
  onWindows("runs the copy in a second PowerShell and reports that PowerShell's own failure as it is", () => {
    const root = (dir = mkdtempSync(join(tmpdir(), "planner-copy-")));
    const { live, db } = liveDatabase(root);
    db.close();
    const copy = join(root, "copy");
    mkdirSync(copy);
    runCopy(plainCopy(live, copy), copy, { verb: "Open" });
    expect(rowsIn(copy)).toEqual({ n: 3 });
    const failed = join(root, "failed");
    mkdirSync(failed);
    expect(() => runCopy(plainCopy(join(root, "missing"), failed), failed, { verb: "Open" })).toThrow(/robocopy could not copy from .*missing/);
    let error = "";
    try {
      runCopy(plainCopy(live, failed), failed, { verb: "NoSuchVerb" });
    } catch (e) {
      error = /** @type {Error} */ (e).message;
    }
    expect(error).toMatch(/^Copying the planner's training.db failed: /);
    expect(error).not.toContain("CLIXML");
    expect(error).not.toContain("declined");
  }, 60_000);
});
