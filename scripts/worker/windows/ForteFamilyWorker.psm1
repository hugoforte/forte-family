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
    $missing = @('FORTE_FAMILY_URL', 'WORKER_TOKEN', 'AI_BASE_URL', 'AI_MODEL') | Where-Object { $names -notcontains $_ }
    if ($missing) { return "$Path sets no $($missing -join ', ')" }
    $null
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
    # Task Scheduler stores the user with or without the machine name, as it was registered.
    $sameUser = { param($a) ($a -split '\\')[-1] -eq ($UserId -split '\\')[-1] }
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
    $drift.ToArray()
}

Export-ModuleMember -Function Test-WorkerEnvFile, Get-WorkerTaskDrift
