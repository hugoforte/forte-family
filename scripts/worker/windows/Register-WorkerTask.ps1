<#
.SYNOPSIS
    Registers the "ForteFamily Worker" scheduled task: Start-Worker.ps1 when you log on.

.DESCRIPTION
    The task runs Start-Worker.ps1 beside this script as the current user, from logon, while
    logged on, with no time limit, on battery too. Start-Worker.ps1 keeps the Worker running and
    starts it again itself when it stops; Task Scheduler only starts it. A second start while it
    runs is ignored. It runs in a console nobody sees (conhost --headless), which closing a window
    cannot stop. It needs no administrator rights.

    Register it from the clone Start-Worker.ps1 keeps in its WorkRoot
    (%LOCALAPPDATA%\forte-family-worker\forte-family), so the task runs the script on main.

.PARAMETER Check
    Report whether the task is registered as this script would register it, and whether the
    Worker could start (worker.env readable, node and git found). Changes nothing, and exits 1
    when anything differs.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\forte-family-worker\forte-family\scripts\worker\windows\Register-WorkerTask.ps1"

    Windows runs no scripts by default: -ExecutionPolicy Bypass allows this one run only.

.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File "$env:LOCALAPPDATA\forte-family-worker\forte-family\scripts\worker\windows\Register-WorkerTask.ps1" -Check
#>
[CmdletBinding()]
param(
    [string]$TaskName = 'ForteFamily Worker',
    [string]$WorkRoot = (Join-Path $env:LOCALAPPDATA 'forte-family-worker'),
    [switch]$Check
)

$ErrorActionPreference = 'Stop'
Import-Module (Join-Path $PSScriptRoot 'ForteFamilyWorker.psm1') -Force
$script = Join-Path $PSScriptRoot 'Start-Worker.ps1'
$execute = 'conhost.exe'
$arguments = "--headless powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$script`" -WorkRoot `"$WorkRoot`""
$userId = "$env:USERDOMAIN\$env:USERNAME"

if ($Check) {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $drift = @(Get-WorkerTaskDrift -Task $task -Execute $execute -Arguments $arguments -UserId $userId)
    $drift += @(Test-WorkerEnvFile -Path (Join-Path $WorkRoot 'worker.env')) | Where-Object { $_ }
    foreach ($tool in 'node', 'git') {
        if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { $drift += "$tool is not on the PATH" }
    }
    if ($drift) { $drift | ForEach-Object { Write-Host "to do: $_" } }
    else { Write-Host "ok: '$TaskName' starts $script when $userId logs on ($("$($task.State)".ToLower()) now)" }
    exit ([int]($drift.Count -gt 0))
}

$action = New-ScheduledTaskAction -Execute $execute -Argument $arguments -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description "Keeps the Family's Worker running (docs/guides/worker.md): it takes AI Work from the deployment." `
    -Force | Out-Null
Write-Host "Registered '$TaskName': starts $script when $userId logs on"
Write-Host "Start it now with: Start-ScheduledTask -TaskName '$TaskName'"
