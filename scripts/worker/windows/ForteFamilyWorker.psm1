# What Start-Worker.ps1 and Register-WorkerTask.ps1 decide, kept apart from Task Scheduler and
# processes so ForteFamilyWorker.Tests.ps1 can check it.

function Test-WorkerEnvFile {
    <#
    Why the Worker could not read its settings from this file, or $null when it can. Node's
    --env-file reads UTF-8 without a byte order mark: with one, the first setting is lost; a
    UTF-16 file loses every setting. Says nothing of the values, as the file holds the key.
    #>
    param([Parameter(Mandatory)][string]$Path)
    if (-not (Test-Path -LiteralPath $Path -PathType Leaf)) {
        return "There is no $Path`: write the Worker's settings there first (docs/guides/worker.md, 'On Windows')"
    }
    $bytes = [IO.File]::ReadAllBytes($Path)
    if ($bytes.Length -ge 3 -and $bytes[0] -eq 0xEF -and $bytes[1] -eq 0xBB -and $bytes[2] -eq 0xBF) {
        return "$Path starts with a UTF-8 byte order mark, which hides its first setting from Node: write it again without one (docs/guides/worker.md shows how)"
    }
    if ($bytes.Length -ge 2 -and (($bytes[0] -eq 0xFF -and $bytes[1] -eq 0xFE) -or ($bytes[0] -eq 0xFE -and $bytes[1] -eq 0xFF))) {
        return "$Path is UTF-16, which Node cannot read: write it again as UTF-8 without a byte order mark (docs/guides/worker.md shows how)"
    }
    $names = [Text.Encoding]::UTF8.GetString($bytes) -split "`r?`n" |
        Where-Object { $_ -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*\S' } |
        ForEach-Object { $Matches[1] }
    $missing = @(
        @('FORTE_FAMILY_URL', 'WORKER_TOKEN') | Where-Object { $names -notcontains $_ }
        # A kind of AI Work may have its own model instead of the default (modelFor in lib.mjs).
        @('AI_BASE_URL', 'AI_MODEL') | Where-Object { $name = $_; -not ($names | Where-Object { $_ -eq $name -or $_ -like "$($name)_*" }) }
    )
    if ($missing) { return "$Path sets no $($missing -join ', ')" }
    $null
}

function Read-WorkerEnvFile {
    <#
    The settings in an env file, NAME to value, as Node's --env-file reads them: one NAME=value
    per line, # comments, values optionally in quotes. Never print what it returns: it holds the key.
    #>
    param([Parameter(Mandatory)][string]$Path)
    $settings = @{}
    foreach ($line in [IO.File]::ReadAllLines($Path)) {
        if ($line -match '^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$') {
            $name, $value = $Matches[1], $Matches[2]
            if ($value -match '^(["''])(.*)\1$') { $value = $Matches[2] }
            $settings[$name] = $value
        }
    }
    $settings
}

function Get-OllamaUrl {
    <#
    Ollama's address when the Worker uses Ollama on this machine: the first AI_BASE_URL, default
    or per kind, on a loopback address at Ollama's port, 11434, as scheme://host:port; else $null.
    #>
    param([Parameter(Mandatory)][hashtable]$Settings)
    foreach ($name in @($Settings.Keys | Where-Object { $_ -match '^AI_BASE_URL(_.+)?$' } | Sort-Object)) {
        $uri = $null
        if ([Uri]::TryCreate($Settings[$name], 'Absolute', [ref]$uri) -and $uri.IsLoopback -and $uri.Port -eq 11434) {
            return "$($uri.Scheme)://$($uri.Authority)"
        }
    }
    $null
}

function Restore-OllamaServer {
    <#
    Keeps Ollama's server answering at Url. When it does not, waits GraceSeconds for it to come
    back by itself (Ollama's app starts it at logon), then starts ollama serve hidden, its log in
    LogPath. Returns what it did, or $null when the server answered.
    #>
    param(
        [Parameter(Mandatory)][string]$Url,
        [string]$OllamaPath,
        [Parameter(Mandatory)][string]$LogPath,
        [int]$GraceSeconds = 20,
        [int]$WaitSeconds = 30
    )
    $answers = {
        try { $null = Invoke-WebRequest -Uri "$Url/api/version" -UseBasicParsing -TimeoutSec 5; $true } catch { $false }
    }
    $within = {
        param([int]$Seconds)
        for ($i = 0; $i -lt $Seconds; $i++) { if (& $answers) { return $true }; Start-Sleep -Seconds 1 }
        [bool](& $answers)
    }
    if (& $answers) { return $null }
    if (-not $OllamaPath) { return "Ollama's server at $Url does not answer and ollama.exe is not installed" }
    if (& $within $GraceSeconds) { return $null }
    # ollama serve listens where OLLAMA_HOST says; make that the address the Worker uses.
    $env:OLLAMA_HOST = ([Uri]$Url).Authority
    Start-Process -FilePath $OllamaPath -ArgumentList 'serve' -WindowStyle Hidden `
        -RedirectStandardError $LogPath -RedirectStandardOutput "$LogPath.out" | Out-Null
    if (& $within $WaitSeconds) { return "Ollama's server at $Url was down: started it" }
    "Ollama's server at $Url was down and did not answer $WaitSeconds s after a start (see $LogPath)"
}

function Find-Ollama {
    <# ollama.exe on the PATH, else where Ollama's installer puts it for this user; else $null. #>
    $found = (Get-Command ollama -ErrorAction SilentlyContinue).Source
    if ($found) { return $found }
    $default = Join-Path $env:LOCALAPPDATA 'Programs\Ollama\ollama.exe'
    if (Test-Path -LiteralPath $default) { return $default }
    $null
}

function Clear-InheritedWorkerEnv {
    <#
    Removes the Worker's settings from this process, so the Worker started from it reads them
    from worker.env alone: Node's --env-file never overrides a variable already set.
    #>
    Get-ChildItem Env: |
        Where-Object { $_.Name -match '^(FORTE_FAMILY_URL|WORKER_TOKEN|POLL_SECONDS|AI_.*)$' } |
        ForEach-Object { Remove-Item -LiteralPath "Env:$($_.Name)" }
}

function Get-WorkerRecord {
    <# What worker.pid keeps of a Worker: its process id and start time (UTC ticks). #>
    param([Parameter(Mandatory)]$Process)
    "$($Process.Id) $($Process.StartTime.ToUniversalTime().Ticks)"
}

function Test-SameWorker {
    <#
    Whether Process is the Worker that Record (from Get-WorkerRecord) describes. Windows reuses
    process ids, so the start time must match too; anything it cannot tell is not the Worker.
    #>
    param([string]$Record, $Process)
    $id, $ticks = "$Record".Trim() -split '\s+'
    if (-not $Process -or -not $ticks -or $Process.ProcessName -ne 'node' -or "$($Process.Id)" -ne $id) { return $false }
    try { $Process.StartTime.ToUniversalTime().Ticks -eq [long]$ticks } catch { $false }
}

function Get-StartLock {
    <#
    Opens Path for this copy alone and returns it, held for the whole run so a second copy cannot
    take it; Windows lets go when the process ends, however it ends. A copy whose task was just
    stopped lets go once it notices, which a slow git fetch can delay, so this waits for as long
    as its own task runs, and returns $null once that task is stopped.
    #>
    param([Parameter(Mandatory)][string]$Path, [Parameter(Mandatory)][scriptblock]$Stopped)
    $said = $false
    for (;;) {
        try { return [IO.File]::Open($Path, 'OpenOrCreate', 'ReadWrite', 'None') }
        catch [IO.IOException] {
            if (& $Stopped) { return $null }
            if (-not $said) { Write-Host "Another Start-Worker.ps1 runs the Worker: waiting for it to end"; $said = $true }
            Start-Sleep -Seconds 3
        }
    }
}

function Start-WorkerNode {
    <#
    Starts the Worker and returns its process, or $null when the task was stopped while it
    started: that Worker is stopped again, so a stopped task leaves none running.
    #>
    param(
        [Parameter(Mandatory)][string]$FilePath,
        [Parameter(Mandatory)][string[]]$ArgumentList,
        [Parameter(Mandatory)][string]$WorkingDirectory,
        [Parameter(Mandatory)][string]$StandardOutput,
        [Parameter(Mandatory)][string]$StandardError,
        [Parameter(Mandatory)][scriptblock]$Stopped
    )
    $worker = Start-Process -FilePath $FilePath -ArgumentList $ArgumentList -WorkingDirectory $WorkingDirectory `
        -NoNewWindow -PassThru -RedirectStandardOutput $StandardOutput -RedirectStandardError $StandardError
    # Without its handle taken now, Windows PowerShell never reports the exit code.
    $null = $worker.Handle
    if (& $Stopped) {
        Stop-Process -InputObject $worker -Force
        return $null
    }
    $worker
}

function Wait-WorkerPause {
    <# Waits Seconds, looking every 2 seconds whether the task was stopped; $true if it was. #>
    param([Parameter(Mandatory)][int]$Seconds, [Parameter(Mandatory)][scriptblock]$Stopped)
    $until = (Get-Date).AddSeconds($Seconds)
    while ((Get-Date) -lt $until) {
        if (& $Stopped) { return $true }
        Start-Sleep -Milliseconds ([Math]::Max(0, [Math]::Min(2000, ($until - (Get-Date)).TotalMilliseconds)))
    }
    [bool](& $Stopped)
}

function Get-WorkerTaskDrift {
    <#
    How a registered task differs from the one Register-WorkerTask.ps1 makes; empty means it
    would start the Worker when UserId logs on. Task is what Get-ScheduledTask returns, or $null.
    #>
    param(
        $Task,
        [Parameter(Mandatory)][string]$Execute,
        [Parameter(Mandatory)][string]$Arguments,
        [Parameter(Mandatory)][string]$UserId
    )
    if (-not $Task) { return @('the task is not registered') }
    $drift = New-Object System.Collections.Generic.List[string]
    # Task Scheduler stores the user with or without the machine name, as it was registered;
    # two names that both carry one must carry the same.
    $sameUser = {
        param($a)
        if ("$a".Contains('\') -and $UserId.Contains('\')) { return $a -eq $UserId }
        ("$a" -split '\\')[-1] -eq ($UserId -split '\\')[-1]
    }
    if ("$($Task.State)" -eq 'Disabled') { $drift.Add('the task is disabled') }
    $actions = @($Task.Actions)
    if ($actions.Count -ne 1 -or $actions[0].Execute -ne $Execute -or $actions[0].Arguments -ne $Arguments) {
        $drift.Add("it runs '$(($actions | ForEach-Object { "$($_.Execute) $($_.Arguments)" }) -join '; ')', not '$Execute $Arguments'")
    }
    $triggers = @($Task.Triggers)
    if ($triggers.Count -ne 1 -or $triggers[0].CimClass.CimClassName -ne 'MSFT_TaskLogonTrigger' -or -not $triggers[0].Enabled -or -not (& $sameUser $triggers[0].UserId)) {
        $drift.Add("it does not have exactly one enabled trigger for when $UserId logs on")
    }
    if ("$($Task.Settings.ExecutionTimeLimit)" -ne 'PT0S') { $drift.Add("its time limit is $($Task.Settings.ExecutionTimeLimit), so Windows stops the Worker") }
    if ($Task.Settings.DisallowStartIfOnBatteries -or $Task.Settings.StopIfGoingOnBatteries) { $drift.Add('it stops or does not start on battery') }
    if ("$($Task.Settings.MultipleInstances)" -ne 'IgnoreNew') { $drift.Add("a second start does $($Task.Settings.MultipleInstances), not IgnoreNew") }
    if (-not (& $sameUser $Task.Principal.UserId) -or "$($Task.Principal.LogonType)" -ne 'Interactive') {
        $drift.Add("it runs as $($Task.Principal.UserId) ($($Task.Principal.LogonType)), not $UserId while logged on")
    }
    if ("$($Task.Principal.RunLevel)" -ne 'Limited') { $drift.Add("it runs with $($Task.Principal.RunLevel) rights, not Limited") }
    $drift.ToArray()
}

Export-ModuleMember -Function Test-WorkerEnvFile, Read-WorkerEnvFile, Get-OllamaUrl, Restore-OllamaServer, Find-Ollama, Clear-InheritedWorkerEnv, Get-WorkerRecord, Test-SameWorker, Get-StartLock, Start-WorkerNode, Wait-WorkerPause, Get-WorkerTaskDrift
