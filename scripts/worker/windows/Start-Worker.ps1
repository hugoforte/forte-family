<#
.SYNOPSIS
    Runs the Family's Worker on Windows, from a clone of ForteFamily kept for it alone.

.DESCRIPTION
    Brings the clone in WorkRoot to origin/main (cloning it the first time), then runs
    scripts/worker/worker.mjs with Node, reading its settings from EnvFile with Node's
    --env-file. What it prints goes to worker.log and worker.err.log beside EnvFile, replaced on
    each start. The clone is reset hard on every start, so never work in it.

    EnvFile holds the Worker's key and model settings (docs/guides/worker.md), one NAME=value per
    line. It is a secret: keep it in WorkRoot, outside any checkout.

    Register-WorkerTask.ps1 runs this at logon.

.EXAMPLE
    .\scripts\worker\windows\Start-Worker.ps1
#>
[CmdletBinding()]
param(
    [string]$WorkRoot = (Join-Path $env:LOCALAPPDATA 'forte-family-worker'),
    [string]$RepoUrl = 'https://github.com/hugoforte/forte-family.git'
)

$ErrorActionPreference = 'Stop'
$envFile = Join-Path $WorkRoot 'worker.env'
$clone = Join-Path $WorkRoot 'forte-family'
$log = Join-Path $WorkRoot 'worker.log'
$errLog = Join-Path $WorkRoot 'worker.err.log'

if (-not (Test-Path $envFile)) {
    throw "No ${envFile}: write the Worker's settings there first (docs/guides/worker.md, 'Set it up')"
}
$node = (Get-Command node -ErrorAction Stop).Source
$git = (Get-Command git -ErrorAction Stop).Source

function Invoke-Git {
    & $git @args
    if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed with exit code $LASTEXITCODE" }
}

if (-not (Test-Path (Join-Path $clone '.git'))) {
    Invoke-Git clone --quiet $RepoUrl $clone
}
else {
    Invoke-Git -C $clone fetch --quiet origin main
    Invoke-Git -C $clone reset --quiet --hard origin/main
}

$worker = Join-Path $clone 'scripts\worker\worker.mjs'
# Node writes both logs as it runs; each start replaces them.
$process = Start-Process -FilePath $node -ArgumentList "--env-file=`"$envFile`"", "`"$worker`"" `
    -WorkingDirectory $clone -NoNewWindow -PassThru -Wait `
    -RedirectStandardOutput $log -RedirectStandardError $errLog
exit $process.ExitCode
