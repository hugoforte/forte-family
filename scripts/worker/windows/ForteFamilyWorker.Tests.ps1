# Pester 5 or later: Invoke-Pester scripts/worker/windows
BeforeAll {
    Import-Module (Join-Path $PSScriptRoot 'ForteFamilyWorker.psm1') -Force
    $script:dir = Join-Path ([IO.Path]::GetTempPath()) "ffw-tests-$([guid]::NewGuid())"
    New-Item -ItemType Directory $script:dir | Out-Null
    $script:good = "FORTE_FAMILY_URL=https://example-family.convex.site`nWORKER_TOKEN=made-up`nAI_BASE_URL=http://127.0.0.1:11434/v1`nAI_MODEL=small-model`n"
}
AfterAll { Remove-Item -Recurse -Force $script:dir }

Describe 'Test-WorkerEnvFile' {
    It 'accepts UTF-8 without a byte order mark, with LF or CRLF' {
        $path = Join-Path $script:dir 'lf.env'
        [IO.File]::WriteAllText($path, $script:good)
        Test-WorkerEnvFile -Path $path | Should -BeNullOrEmpty
        [IO.File]::WriteAllText($path, $script:good.Replace("`n", "`r`n"))
        Test-WorkerEnvFile -Path $path | Should -BeNullOrEmpty
    }

    It 'says when the file is missing' {
        Test-WorkerEnvFile -Path (Join-Path $script:dir 'none.env') | Should -BeLike 'There is no *none.env: write the Worker*'
    }

    It 'refuses a byte order mark, which hides the first setting from Node' {
        $path = Join-Path $script:dir 'bom.env'
        [IO.File]::WriteAllText($path, $script:good, (New-Object Text.UTF8Encoding $true))
        Test-WorkerEnvFile -Path $path | Should -BeLike '*UTF-8 byte order mark*'
    }

    It 'refuses UTF-16, which Node cannot read' {
        $path = Join-Path $script:dir 'utf16.env'
        [IO.File]::WriteAllText($path, $script:good, [Text.Encoding]::Unicode)
        Test-WorkerEnvFile -Path $path | Should -BeLike '*is UTF-16*'
    }

    It 'names the missing settings, never the values' {
        $path = Join-Path $script:dir 'partial.env'
        [IO.File]::WriteAllText($path, "WORKER_TOKEN=made-up`nAI_MODEL=`n")
        $problem = Test-WorkerEnvFile -Path $path
        $problem | Should -BeLike '*sets no FORTE_FAMILY_URL, AI_BASE_URL, AI_MODEL'
        $problem | Should -Not -BeLike '*made-up*'
    }
}

Describe 'Get-WorkerTaskDrift' {
    BeforeAll {
        $script:expected = @{ Execute = 'conhost.exe'; Arguments = '--headless powershell.exe -File "x"'; UserId = 'HOST\pat' }
        function New-Task([hashtable]$Change = @{}) {
            $task = [pscustomobject]@{
                State     = 'Ready'
                Actions   = @([pscustomobject]@{ Execute = 'conhost.exe'; Arguments = '--headless powershell.exe -File "x"' })
                Triggers  = @([pscustomobject]@{ CimClass = [pscustomobject]@{ CimClassName = 'MSFT_TaskLogonTrigger' }; Enabled = $true; UserId = 'pat' })
                Settings  = [pscustomobject]@{ ExecutionTimeLimit = 'PT0S'; DisallowStartIfOnBatteries = $false; StopIfGoingOnBatteries = $false; MultipleInstances = 'IgnoreNew' }
                Principal = [pscustomobject]@{ UserId = 'HOST\pat'; LogonType = 'Interactive' }
            }
            foreach ($key in $Change.Keys) { & $Change[$key] $task }
            $task
        }
    }

    It 'finds nothing on a task as registered, whether the user is stored with the machine name or not' {
        Get-WorkerTaskDrift -Task (New-Task) @script:expected | Should -BeNullOrEmpty
    }

    It 'says when the task is not registered' {
        Get-WorkerTaskDrift -Task $null @script:expected | Should -Be 'the task is not registered'
    }

    It 'catches each way the task would not keep the Worker running' {
        $cases = @{
            'the task is disabled'                    = { param($t) $t.State = 'Disabled' }
            "it runs 'powershell.exe *'"              = { param($t) $t.Actions[0].Execute = 'powershell.exe' }
            'it does not have exactly one enabled*'   = { param($t) $t.Triggers[0].Enabled = $false }
            'its time limit is PT1H*'                 = { param($t) $t.Settings.ExecutionTimeLimit = 'PT1H' }
            'it stops or does not start on battery'   = { param($t) $t.Settings.StopIfGoingOnBatteries = $true }
            'a second start does Parallel*'           = { param($t) $t.Settings.MultipleInstances = 'Parallel' }
            'it runs as HOST\sam (Interactive)*'      = { param($t) $t.Principal.UserId = 'HOST\sam' }
        }
        foreach ($case in $cases.GetEnumerator()) {
            @(Get-WorkerTaskDrift -Task (New-Task @{ x = $case.Value }) @script:expected) | Should -BeLike $case.Key
        }
    }
}
