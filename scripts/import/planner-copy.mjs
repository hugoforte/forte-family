// A copy of the running planner's training.db for the history export, on
// Windows. The planner's data folder is readable only by its service
// account, so the copy is made by one elevated PowerShell (the UAC prompt
// asks once) with robocopy's backup mode, which reads past the folder's ACLs
// without changing them. Everything else runs as the caller.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

// The planner's scheduled task, as its installer (hugoforte/dotfiles-private,
// install-yuvomi-modules.ps1) names it.
export const PLANNER_TASK = "Yuvomi Modules";
// The database and its write-ahead log. The -shm file is an index SQLite
// rebuilds from the log, and it changes on every read, so it is not copied.
export const COPIED = ["training.db", "training.db-wal"];
const TRIES = 5;
// Start-Process's error when the UAC prompt is declined (ERROR_CANCELLED).
const DECLINED = 1223;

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
    const data = a.match(/(?:^|\s)--data(?:\s+|=)(?:"([^"]+)"|([^\s"]+))/);
    if (data) return data[1] ?? data[2];
  }
  throw new Error(`The planner's task "${PLANNER_TASK}" starts it without --data, so its data folder is unknown`);
}

// A string as a PowerShell expression. Base64 keeps every character of a
// path out of PowerShell's parser, which takes curly quotes as quotes too.
/** @param {string} value */
const literal = (value) => `([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${Buffer.from(value, "utf8").toString("base64")}')))`;

// PowerShell writes its errors to a redirected stderr as CLIXML; their text
// is in the Error strings, with line breaks escaped.
/** @param {string} stderr */
const errorText = (stderr) =>
  stderr.startsWith("#< CLIXML")
    ? [...stderr.matchAll(/<S S="Error">([\s\S]*?)<\/S>/g)].map((m) => xmlText(m[1]).replace(/_x000D__x000A_/g, "\n")).join("").trim()
    : stderr.trim();

/**
 * The PowerShell that copies the database into dest: robocopy in backup mode
 * (it needs the Administrators' backup right; the tests copy without it),
 * each pass into a folder of its own, until two passes in a row are the same
 * bytes, so the database and its log are one moment's. Windows does not
 * update an open file's listed size and time, so only the bytes can say the
 * planner wrote in between. The copies take dest's ACLs, not the source's,
 * so dest is made the caller's alone (privateFolder) before this runs.
 * @param {string} source @param {string} dest
 * @param {{ backup?: boolean }} options
 */
export function copyScript(source, dest, { backup = true } = {}) {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$source = ${literal(source)}; $dest = ${literal(dest)}`,
    `$files = @(${COPIED.map((f) => `'${f}'`).join(", ")})`,
    "$last = $null; $lastPass = $null",
    "for ($try = 1; ; $try++) {",
    "  $pass = [IO.Path]::Combine($dest, \"pass-$try\"); [void][IO.Directory]::CreateDirectory($pass)",
    `  & robocopy $source $pass @files${backup ? " /B" : ""} /IS /IT /COPY:DAT /R:2 /W:1 /NP /NJH /NJS /NFL /NDL | Out-Null`,
    "  $code = $LASTEXITCODE",
    "  if ($code -ge 8) { throw \"robocopy could not copy from $source (exit code $code)\" }",
    "  $hash = ($files | ForEach-Object { $f = [IO.Path]::Combine($pass, $_); if ([IO.File]::Exists($f)) { (Get-FileHash -LiteralPath $f -Algorithm SHA256).Hash } else { '-' } }) -join ','",
    "  if ($hash -eq $last) {",
    "    foreach ($f in $files) { $from = [IO.Path]::Combine($pass, $f); if ([IO.File]::Exists($from)) { [IO.File]::Move($from, [IO.Path]::Combine($dest, $f)) } }",
    "    Remove-Item -LiteralPath $pass, $lastPass -Recurse -Force",
    "    break",
    "  }",
    `  if ($try -ge ${TRIES}) { throw 'The planner kept writing to training.db while it was copied; try again in a minute' }`,
    "  if ($lastPass) { Remove-Item -LiteralPath $lastPass -Recurse -Force }",
    "  $last = $hash; $lastPass = $pass",
    "}",
  ].join("\n");
}

/** @param {string} script */
const encoded = (script) => Buffer.from(script, "utf16le").toString("base64");

/**
 * Runs the copy script, elevated unless told not to (the tests copy a folder
 * they can read, and run the elevated branch with another verb, which asks
 * nothing). An elevated run's errors cannot reach this console, so it writes
 * them to a file beside the copies.
 * @param {string} script @param {string} dest
 * @param {{ elevate?: boolean, verb?: string }} options
 */
export function runCopy(script, dest, { elevate = true, verb = "RunAs" } = {}) {
  // No test may raise the UAC prompt on the machine it runs on; vitest sets
  // VITEST, and the processes a test starts inherit it.
  if (elevate && verb === "RunAs" && process.env.VITEST) throw new Error("A test would have raised the Windows prompt: pass elevate: false or another verb");
  const errors = join(dest, "copy-error.txt");
  const guarded = `try {\n${script}\n} catch { Set-Content -LiteralPath ${literal(errors)} -Value $_.Exception.Message -Encoding UTF8; exit 1 }`;
  const command = elevate
    ? [
        "$ErrorActionPreference = 'Stop'",
        `try { $p = Start-Process powershell -Verb ${verb} -Wait -PassThru -WindowStyle Hidden -ArgumentList '-NoProfile','-NonInteractive','-EncodedCommand','${encoded(guarded)}' }`,
        "catch {",
        "  for ($e = $_.Exception; $e; $e = $e.InnerException) {",
        `    if ($e -is [ComponentModel.Win32Exception] -and $e.NativeErrorCode -eq ${DECLINED}) { exit 3 }`,
        "  }",
        "  [Console]::Error.WriteLine($_.Exception.Message); exit 4",
        "}",
        "exit $p.ExitCode",
      ].join("\n")
    : guarded;
  const r = spawnSync("powershell", ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded(command)], { encoding: "utf8" });
  if (r.error) throw new Error(`PowerShell could not start: ${r.error.message}`);
  if (r.status === 3) throw new Error("The Windows prompt was declined, so nothing was copied");
  if (r.status !== 0) {
    const why = existsSync(errors) ? readFileSync(errors, "utf8").replace(/^﻿/, "").trim() : errorText(r.stderr) || r.stdout.trim();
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

// Windows' own tools, by path: a Git or MSYS folder on PATH has a whoami of
// its own.
/** @param {string} exe */
const system32 = (exe) => join(process.env.SystemRoot ?? "C:\\Windows", "System32", exe);

/** The SID of the account this process runs as, from its own token. */
export function currentUserSid() {
  const r = spawnSync(system32("whoami.exe"), ["/user", "/fo", "csv", "/nh"], { encoding: "utf8" });
  const sid = r.status === 0 ? r.stdout.match(/"(S-1-[\d-]+)"/)?.[1] : undefined;
  if (!sid) throw new Error(`Could not tell which Windows account runs this, so the copy cannot be made yours: ${(r.stderr || r.stdout).trim()}`);
  return sid;
}

/**
 * Makes a folder its owner's alone, before anything is copied into it: the
 * caller, SYSTEM and Administrators (the elevated copy writes as one) get
 * full control, and nothing is inherited from the folder above it.
 * @param {string} path @param {string} sid the caller's, from currentUserSid
 */
export function privateFolder(path, sid) {
  const r = spawnSync(system32("icacls.exe"), [path, "/inheritance:r", "/grant:r", `*${sid}:(OI)(CI)F`, "*S-1-5-18:(OI)(CI)F", "*S-1-5-32-544:(OI)(CI)F", "/Q"], { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`Could not make ${path} yours alone: ${(r.stderr || r.stdout).trim()}`);
}

// The folders the copies go in, named by the time their run started.
export const COPY_PREFIX = "forte-family-planner-copy-";
// Longer than any run takes, prompt included.
const LEFT_BEHIND_AFTER_MS = 60 * 60 * 1000;

/**
 * The copy folders among names that a run stopped with Ctrl+C left behind:
 * started over an hour ago, so no run still going owns them.
 * @param {string[]} names @param {number} now
 */
export function staleCopies(names, now) {
  return names.filter((name) => {
    if (!name.startsWith(COPY_PREFIX)) return false;
    const started = Number(name.slice(COPY_PREFIX.length));
    return Number.isInteger(started) && now - started > LEFT_BEHIND_AFTER_MS;
  });
}
