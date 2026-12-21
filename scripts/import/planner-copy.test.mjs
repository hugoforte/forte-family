import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, describe, expect, it } from "vitest";
import { copyScript, plannerDataDir, runCopy } from "./planner-copy.mjs";

// The Arguments line of the planner's task as schtasks /xml prints it.
const TASK = `<?xml version="1.0" encoding="UTF-16"?>
<Task><Actions Context="Author"><Exec><Command>cmd.exe</Command>
<Arguments>/d /c ""D:\\YuvomiModules\\node\\node.exe" --env-file="D:\\YuvomiModules\\yuvomi-modules.env" bin\\yuvomi-modules.mjs serve --port 3071 --data "D:\\Yuvomi Modules\\data" &gt;&gt; "D:\\YuvomiModules\\logs\\yuvomi-modules.log" 2&gt;&amp;1"</Arguments>
</Exec></Actions></Task>`;

// The copy as the elevated run makes it, but without backup mode, which needs
// the Administrators' backup right.
const me = `${process.env.USERDOMAIN}\\${process.env.USERNAME}`;
const plainCopy = (/** @type {string} */ source, /** @type {string} */ dest) => copyScript(source, dest, me, { backup: false });

/** @type {string | undefined} */
let dir;
afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

describe("the planner's data copy", () => {
  it("finds the planner's data folder in its scheduled task, and says when the task names none", () => {
    expect(plannerDataDir(TASK)).toBe("D:\\Yuvomi Modules\\data");
    expect(plannerDataDir("<Arguments>serve --data D:\\data</Arguments>")).toBe("D:\\data");
    expect(() => plannerDataDir("<Arguments>serve --port 3071</Arguments>")).toThrow('The planner\'s task "Yuvomi Modules" starts it without --data');
  });

  it("quotes every path it hands PowerShell", () => {
    const script = copyScript("D:\\O'Brien\\data", "C:\\Users\\Sam\\Downloads\\copy", "HOME\\sam");
    expect(script).toContain("$source = 'D:\\O''Brien\\data'");
    expect(script).toContain("$files = @('training.db', 'training.db-wal')");
    expect(script).toContain(" /B /COPY:DAT ");
  });

  it.runIf(process.platform === "win32")("copies a live database and its log, not its index, so the export reads every row", () => {
    dir = mkdtempSync(join(tmpdir(), "planner-copy-"));
    const live = join(dir, "data");
    const copy = join(dir, "copy");
    mkdirSync(live);
    mkdirSync(copy);
    const db = new DatabaseSync(join(live, "training.db"));
    db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0; CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1), (2), (3);");
    try {
      runCopy(plainCopy(live, copy), copy, { elevate: false });
    } finally {
      db.close();
    }
    expect(readdirSync(copy).sort()).toEqual(["training.db", "training.db-wal"]);
    const copied = new DatabaseSync(join(copy, "training.db"), { readOnly: true });
    expect(copied.prepare("SELECT COUNT(*) AS n FROM t").get()).toEqual({ n: 3 });
    copied.close();
  });

  it.runIf(process.platform === "win32")("says why a copy failed, and what it found missing", () => {
    const root = (dir = mkdtempSync(join(tmpdir(), "planner-copy-")));
    const copy = join(root, "copy");
    mkdirSync(copy);
    expect(() => runCopy(plainCopy(join(root, "missing"), copy), copy, { elevate: false })).toThrow(/Copying the planner's training.db failed: robocopy could not copy from .*missing/);
    const empty = join(root, "empty");
    mkdirSync(empty);
    rmSync(join(copy, "copy-error.txt"), { force: true });
    expect(() => runCopy(plainCopy(empty, copy), copy, { elevate: false })).toThrow("The copy has no training.db");
    expect(existsSync(join(copy, "training.db"))).toBe(false);
  });
});
