// A copy of the running planner's training.db for the history export, on
// Windows. The planner's data folder is readable only by its service
// account, so the copy is made by one elevated PowerShell (the UAC prompt
// asks once) with robocopy's backup mode, which reads past the folder's ACLs
// without changing them. Everything else runs as the caller.
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

// The planner's scheduled task, as its installer (hugoforte/dotfiles-private,
// install-yuvomi-modules.ps1) names it.
export const PLANNER_TASK = "Yuvomi Modules";
// The database and its write-ahead log. The -shm file is an index SQLite
// rebuilds from the log, and it changes on every read, so it is not copied.
export const COPIED = ["training.db", "training.db-wal"];
const TRIES = 5;

/** @param {string} text */
const xmlText = (text) => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

/**
 * The folder the planner keeps its databases in: the --data its scheduled
 * task starts it with.
 * @param {string} taskXml what `schtasks /query /xml` prints for the task
 */
export function plannerDataDir(taskXml) {
  const args = [...taskXml.matchAll(/<Arguments>([\s\S]*?)<\/Arguments>/g)].map((m) => xmlText(m[1]));
  for (const a of args) {
    const data = a.match(/--data\s+(?:"([^"]+)"|(\S+))/);
    if (data) return data[1] ?? data[2];
  }
  throw new Error(`The planner's task "${PLANNER_TASK}" starts it without --data, so its data folder is unknown`);
}

/** @param {string} value */
const quoted = (value) => `'${value.replace(/'/g, "''")}'`;

/**
 * The PowerShell that copies the database into dest: robocopy in backup mode
 * (it needs the Administrators' backup right; the tests copy without it),
 * again until a run finds nothing changed since the last, so the database
 * and its log are one moment's. The copies take dest's ACLs, not the
 * source's; the caller is also given Modify on them, so they can read and
 * delete them unelevated.
 * @param {string} source @param {string} dest @param {string} user DOMAIN\name
 * @param {{ backup?: boolean }} options
 */
export function copyScript(source, dest, user, { backup = true } = {}) {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$source = ${quoted(source)}; $dest = ${quoted(dest)}; $user = ${quoted(user)}`,
    `$files = @(${COPIED.map(quoted).join(", ")})`,
    `for ($try = 1; ; $try++) {`,
    `  & robocopy $source $dest @files${backup ? " /B" : ""} /COPY:DAT /R:2 /W:1 /NP /NJH /NJS /NFL /NDL | Out-Null`,
    "  $code = $LASTEXITCODE",
    "  if ($code -ge 8) { throw \"robocopy could not copy from $source (exit code $code)\" }",
    "  if ($try -gt 1 -and $code -eq 0) { break }",
    `  if ($try -ge ${TRIES}) { throw 'The planner kept writing to training.db while it was copied; try again in a minute' }`,
    "}",
    "& icacls $dest /grant \"${user}:(OI)(CI)M\" /T /Q | Out-Null",
    "if ($LASTEXITCODE -ne 0) { throw \"icacls could not give $user access to $dest (exit code $LASTEXITCODE)\" }",
  ].join("\n");
}

/** @param {string} script */
const encoded = (script) => Buffer.from(script, "utf16le").toString("base64");

/**
 * Runs the copy script, elevated unless told not to (the tests copy a folder
 * they can read). An elevated run's errors cannot reach this console, so it
 * writes them to a file beside the copies.
 * @param {string} script @param {string} dest @param {{ elevate?: boolean }} options
 */
export function runCopy(script, dest, { elevate = true } = {}) {
  const errors = join(dest, "copy-error.txt");
  const guarded = `try {\n${script}\n} catch { Set-Content -LiteralPath ${quoted(errors)} -Value $_.Exception.Message; exit 1 }`;
  const command = elevate
    ? [
        "$ErrorActionPreference = 'Stop'",
        `try { $p = Start-Process powershell -Verb RunAs -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded(guarded)}' }`,
        "catch { Write-Error 'The Windows prompt was declined, so nothing was copied'; exit 3 }",
        "exit $p.ExitCode",
      ].join("\n")
    : guarded;
  const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(command)], { encoding: "utf8" });
  if (r.error) throw new Error(`PowerShell could not start: ${r.error.message}`);
  if (r.status === 3) throw new Error("The Windows prompt was declined, so nothing was copied");
  if (r.status !== 0) {
    const why = existsSync(errors) ? spawnSync("powershell", ["-NoProfile", "-Command", `Get-Content -Raw -LiteralPath ${quoted(errors)}`], { encoding: "utf8" }).stdout.trim() : (r.stderr || r.stdout).trim();
    throw new Error(`Copying the planner's training.db failed: ${why || `exit code ${r.status}`}`);
  }
  if (!existsSync(join(dest, "training.db"))) throw new Error(`The copy has no training.db: is the planner's data in the folder its task names?`);
}

/** The planner's data folder, from its scheduled task. */
export function readPlannerDataDir() {
  const r = spawnSync("schtasks", ["/query", "/tn", PLANNER_TASK, "/xml"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`The planner's scheduled task "${PLANNER_TASK}" was not found on this machine: ${(r.stderr || r.stdout).trim()}`);
  return plannerDataDir(r.stdout);
}

/** The signed-in user, as icacls takes it. */
export function currentUser() {
  const domain = process.env.USERDOMAIN;
  const name = process.env.USERNAME;
  if (!domain || !name) throw new Error("USERDOMAIN and USERNAME are not set, so the copy cannot be given to you");
  return `${domain}\\${name}`;
}
