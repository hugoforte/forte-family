<#
.SYNOPSIS
    Registers the "ForteFamily Worker" scheduled task: Start-Worker.ps1 at logon.

.DESCRIPTION
    The task runs Start-Worker.ps1 beside this script as the current user while that user is
    logged on, from the moment they log on, with no time limit. If the Worker stops with an
    error, Windows starts it again after a minute, up to 3 times. A second start while one runs
    is ignored. PowerShell runs with a hidden window. It needs no administrator rights.

    Register it from a checkout that stays put; Start-Worker.ps1 runs the Worker from its own
    clone, kept on origin/main.

.PARAMETER Check
    Report whether the task is registered as this script would register it. Changes nothing,
    and exits 1 when anything differs.

.EXAMPLE
    .\scripts\worker\windows\Register-WorkerTask.ps1

.EXAMPLE
    .\scripts\worker\windows\Register-WorkerTask.ps1 -Check
#>
[CmdletBinding()]
param(
    [string]$TaskName = 'ForteFamily Worker',
    [switch]$Check
)

$ErrorActionPreference = 'Stop'
$script = Join-Path $PSScriptRoot 'Start-Worker.ps1'
$arguments = "-NoProfile -NonInteractive -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$script`""
$userId = "$env:USERDOMAIN\$env:USERNAME"

if ($Check) {
    $task = Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
    $drift = @()
    if (-not $task) { $drift += 'not registered' }
    else {
        if ($task.Actions[0].Arguments -ne $arguments) { $drift += "runs '$($task.Actions[0].Arguments)'" }
        if (-not ($task.Triggers | Where-Object { $_.CimClass.CimClassName -eq 'MSFT_TaskLogonTrigger' -and $_.UserId -eq $userId })) {
            $drift += "does not start when $userId logs on"
        }
    }
    if ($drift) { $drift | ForEach-Object { Write-Host "to do: '$TaskName' $_" } }
    else { Write-Host "ok: '$TaskName' runs $script when $userId logs on" }
    exit ([int]($drift.Count -gt 0))
}

$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument $arguments -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $userId
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew `
    -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId $userId -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $settings -Principal $principal `
    -Description "Runs the Family's Worker (docs/guides/worker.md), which takes AI Work from the deployment." `
    -Force | Out-Null
Write-Host "Registered '$TaskName': starts when $userId logs on, running $script"
Write-Host "Start it now with: Start-ScheduledTask -TaskName '$TaskName'"
