<#
.SYNOPSIS
    Keeps the Family's Worker running on Windows, from a clone of ForteFamily kept for it alone.

.DESCRIPTION
    In a loop that never ends by itself:
      1. brings the clone in WorkRoot to origin/main (cloning it the first time); when GitHub
         cannot be reached it runs the clone as it is, and without a clone it tries again later;
      2. runs scripts/worker/worker.mjs with Node, reading worker.env in WorkRoot with Node's
         --env-file;
      3. after RestartAfterHours, stops it and goes round again, so the Worker runs what is on main;
         if it stops by itself, waits a minute and goes round again.

    worker.env holds the Worker's key and model settings (docs/guides/worker.md), one NAME=value
    per line, UTF-8 without a byte order mark. It is a secret: keep it in WorkRoot, outside any
    checkout. Without it, or unreadable, this script stops and says why in start.log.

    What this script does goes to start.log in WorkRoot; what the Worker prints goes to
    worker.log and worker.err.log, each replaced when the Worker starts. One copy runs at a time:
    a second waits for the first to end, for as long as its own task runs. When the task is stopped, this
    copy stops the Worker within 20 seconds and ends, and starts nothing after. A Worker left
    running by a copy that was killed is stopped first, once its process id and start time in
    worker.pid show it is that Worker.

    When an AI_BASE_URL in worker.env is Ollama's server on this machine (http on 127.0.0.1,
    localhost or [::1], port 11434), the server is checked every minute, and every 15 seconds
    while it does not answer. Once it has not answered for 20 seconds, this script starts Ollama's
    app if it does not run, else ollama serve hidden (its log in ollama-<time>.log in WorkRoot,
    the last 5 kept), at most once a minute. What it starts outlives the task: to quit Ollama for
    good, stop the task first.

    worker.env alone sets the Worker's variables: the same names set for this process are
    removed before the Worker starts, since Node's --env-file would not override them.

    The clone is reset hard and cleaned at every round, so never work in it. Every round runs
    whatever is on main with your rights, so the Worker is only as safe as the repository.
    worker.mjs imports no packages; if it ever does, this script must run npm ci after the reset.

    Register-WorkerTask.ps1 runs this when you log on.

.EXAMPLE
    .\scripts\worker\windows\Start-Worker.ps1
#>
[CmdletBinding()]
param(
    [string]$WorkRoot = (Join-Path $env:LOCALAPPDATA 'forte-family-worker'),
    [string]$RepoUrl = 'https://github.com/hugoforte/forte-family.git',
    [double]$RestartAfterHours = 24
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ForteFamilyWorker.psm1') -Force
New-Item -ItemType Directory -Force $WorkRoot | Out-Null
$envFile = Join-Path $WorkRoot 'worker.env'
$clone = Join-Path $WorkRoot 'forte-family'
$pidFile = Join-Path $WorkRoot 'worker.pid'

# Stop-ScheduledTask ends only the task's own process (conhost), not this one: when it is gone,
# this copy stops the Worker and ends too.
$parentId = (Get-CimInstance Win32_Process -Filter "ProcessId = $PID").ParentProcessId
$stopped = { -not (Get-Process -Id $parentId -ErrorAction SilentlyContinue) }

$lock = Get-StartLock -Path (Join-Path $WorkRoot 'start.lock') -Stopped $stopped
if (-not $lock) { exit 0 }

Start-Transcript -Path (Join-Path $WorkRoot 'start.log') | Out-Null
try {
    # Nobody sees this window: a prompt for credentials would wait for ever.
    $env:GIT_TERMINAL_PROMPT = '0'
    $env:GCM_INTERACTIVE = 'never'

    $problem = Test-WorkerEnvFile -Path $envFile
    if ($problem) { throw $problem }
    Clear-InheritedWorkerEnv
    $node = (Get-Command node -ErrorAction SilentlyContinue).Source
    if (-not $node) { throw "Node is not on the PATH this task gets (no PowerShell profile runs): add Node's folder to your user PATH" }
    $git = (Get-Command git -ErrorAction SilentlyContinue).Source
    if (-not $git) { throw "Git is not on the PATH this task gets: add Git's folder to your user PATH" }

    # A Worker whose Start-Worker.ps1 was killed (Stop-ScheduledTask) is still running.
    if (Test-Path $pidFile) {
        $record = Get-Content -Raw $pidFile
        $oldId = 0
        $old = if ([int]::TryParse(("$record".Trim() -split '\s+')[0], [ref]$oldId)) { Get-Process -Id $oldId -ErrorAction SilentlyContinue }
        if (Test-SameWorker -Record $record -Process $old) { Write-Host "Stopping the Worker left running (process $($old.Id))"; $old | Stop-Process -Force }
        Remove-Item $pidFile
    }

    function Invoke-Git {
        & $git @args
        if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed with exit code $LASTEXITCODE" }
    }

    # With Ollama on this machine as its model, keep Ollama's server up: its app can stay running
    # with the server gone, and then every piece fails.
    $ollamaUrl = Get-OllamaUrl -Settings (Read-WorkerEnvFile -Path $envFile)
    $ollamaState = @{}
    $ollamaCheckAt = Get-Date
    if ($ollamaUrl) { Write-Host "Keeping Ollama's server at $ollamaUrl running" }
    # Looks every minute while the server answers, at every call while it does not.
    function Repair-Ollama {
        if (-not $ollamaUrl -or (-not $ollamaState.DownSince -and (Get-Date) -lt $script:ollamaCheckAt)) { return }
        $script:ollamaCheckAt = (Get-Date).AddMinutes(1)
        # Found again each time: an update can move or replace it.
        $ollamaPath = Find-Ollama
        $appPath = if ($ollamaPath) { Join-Path (Split-Path $ollamaPath) 'ollama app.exe' }
        if ($appPath -and -not (Test-Path -LiteralPath $appPath)) { $appPath = $null }
        $note = Restore-OllamaServer -Url $ollamaUrl -OllamaPath $ollamaPath -AppPath $appPath -LogDir $WorkRoot -State $ollamaState
        if ($note) { Write-Warning "$(Get-Date -Format o) $note" }
    }

    function Exit-IfStopped {
        param([int]$Seconds = 0)
        if ((Wait-WorkerPause -Seconds $Seconds -Stopped $stopped)) {
            Write-Host "$(Get-Date -Format o) the task was stopped"
            exit 0
        }
    }

    for (;;) {
        try {
            if (-not (Test-Path (Join-Path $clone '.git'))) { Invoke-Git clone --quiet $RepoUrl $clone }
            else {
                Invoke-Git -C $clone fetch --quiet origin main
                Invoke-Git -C $clone reset --quiet --hard origin/main
                Invoke-Git -C $clone clean --quiet -ffdx
            }
        }
        catch {
            if (-not (Test-Path (Join-Path $clone '.git'))) {
                Write-Warning "$($_.Exception.Message); trying again in a minute"
                Exit-IfStopped -Seconds 60
                continue
            }
            Write-Warning "$($_.Exception.Message); running the clone as it is"
        }

        Repair-Ollama
        Exit-IfStopped
        $at = (& $git -C $clone rev-parse --short HEAD)
        Write-Host "$(Get-Date -Format o) starting the Worker at $at"
        $worker = Start-WorkerNode -FilePath $node -WorkingDirectory $clone -Stopped $stopped `
            -ArgumentList "--env-file=`"$envFile`"", "`"$(Join-Path $clone 'scripts\worker\worker.mjs')`"", '--stop-with-parent' `
            -StandardOutput (Join-Path $WorkRoot 'worker.log') -StandardError (Join-Path $WorkRoot 'worker.err.log')
        if (-not $worker) { Write-Host "$(Get-Date -Format o) the task was stopped as the Worker started: stopped it"; exit 0 }
        Set-Content -Path $pidFile -Value (Get-WorkerRecord -Process $worker)
        $restartAt = (Get-Date).AddHours($RestartAfterHours)
        while (-not $worker.WaitForExit(15000)) {
            Repair-Ollama
            if (& $stopped) {
                Write-Host "$(Get-Date -Format o) the task was stopped: stopping the Worker"
                $worker | Stop-Process -Force
                Remove-Item $pidFile -ErrorAction SilentlyContinue
                exit 0
            }
            if ((Get-Date) -ge $restartAt) {
                Write-Host "$(Get-Date -Format o) restarting the Worker to run what is on main now"
                $worker | Stop-Process -Force
                $worker.WaitForExit()
                break
            }
        }
        if ((Get-Date) -lt $restartAt) {
            Write-Warning "$(Get-Date -Format o) the Worker stopped with exit code $($worker.ExitCode) (see worker.err.log); starting it again in a minute"
            Remove-Item $pidFile -ErrorAction SilentlyContinue
            Exit-IfStopped -Seconds 60
        }
        Remove-Item $pidFile -ErrorAction SilentlyContinue
    }
}
catch {
    Write-Error "$(Get-Date -Format o) $($_.Exception.Message)" -ErrorAction Continue
    exit 1
}
finally {
    Stop-Transcript | Out-Null
    $lock.Dispose()
}
