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

    It 'accepts per-kind model settings in place of the defaults, as the Worker does' {
        $path = Join-Path $script:dir 'per-kind.env'
        [IO.File]::WriteAllText($path, "FORTE_FAMILY_URL=https://example-family.convex.site`nWORKER_TOKEN=made-up`nAI_BASE_URL_CHECK_WORKER=http://127.0.0.1:11434/v1`nAI_MODEL_CHECK_WORKER=small-model`n")
        Test-WorkerEnvFile -Path $path | Should -BeNullOrEmpty
    }
}

Describe 'Clear-InheritedWorkerEnv' {
    It "removes this process's Worker settings, so worker.env alone decides them, and leaves the rest" {
        $env:FORTE_FAMILY_URL = 'https://other-family.convex.site'; $env:WORKER_TOKEN = 'other'; $env:AI_MODEL_CHECK_WORKER = 'other'; $env:POLL_SECONDS = '1'
        $env:FFW_TEST_KEEP = 'kept'
        try {
            Clear-InheritedWorkerEnv
            foreach ($name in 'FORTE_FAMILY_URL', 'WORKER_TOKEN', 'AI_MODEL_CHECK_WORKER', 'POLL_SECONDS') {
                [Environment]::GetEnvironmentVariable($name, 'Process') | Should -BeNullOrEmpty
            }
            $env:FFW_TEST_KEEP | Should -Be 'kept'
        }
        finally { Remove-Item Env:FFW_TEST_KEEP -ErrorAction SilentlyContinue }
    }
}

Describe 'Test-SameWorker' {
    BeforeAll {
        $script:started = [datetime]'2026-12-20T03:00:00Z'
        $script:record = "4242 $($script:started.ToUniversalTime().Ticks)"
    }

    It 'knows the Worker it started by process id and start time' {
        Test-SameWorker -Record $script:record -Process ([pscustomobject]@{ Id = 4242; ProcessName = 'node'; StartTime = $script:started }) | Should -BeTrue
    }

    It 'refuses a process that only reuses the id, or that it cannot tell' {
        Test-SameWorker -Record $script:record -Process ([pscustomobject]@{ Id = 4242; ProcessName = 'node'; StartTime = $script:started.AddMinutes(5) }) | Should -BeFalse
        Test-SameWorker -Record $script:record -Process ([pscustomobject]@{ Id = 4242; ProcessName = 'code'; StartTime = $script:started }) | Should -BeFalse
        Test-SameWorker -Record $script:record -Process $null | Should -BeFalse
        Test-SameWorker -Record '4242' -Process ([pscustomobject]@{ Id = 4242; ProcessName = 'node'; StartTime = $script:started }) | Should -BeFalse
    }

    It 'writes the record it reads' {
        $process = [pscustomobject]@{ Id = 4242; ProcessName = 'node'; StartTime = $script:started }
        Test-SameWorker -Record (Get-WorkerRecord -Process $process) -Process $process | Should -BeTrue
    }
}

Describe 'Get-StartLock' {
    BeforeEach {
        Mock Start-Sleep -ModuleName ForteFamilyWorker {}
        $script:lockPath = Join-Path $script:dir "start-$([guid]::NewGuid()).lock"
        $script:holder = [IO.File]::Open($script:lockPath, 'OpenOrCreate', 'ReadWrite', 'None')
    }
    AfterEach { if ($script:holder) { $script:holder.Dispose() } }

    It 'stops waiting when its own task is stopped' {
        $script:calls = 0
        $lock = Get-StartLock -Path $script:lockPath -Stopped { $script:calls++; $script:calls -ge 3 }
        $lock | Should -BeNullOrEmpty
        $script:calls | Should -Be 3
    }

    It 'takes the lock once the other copy lets go, however long that takes' {
        $script:calls = 0
        $lock = Get-StartLock -Path $script:lockPath -Stopped {
            $script:calls++
            if ($script:calls -eq 40) { $script:holder.Dispose(); $script:holder = $null }
            $false
        }
        try {
            $lock | Should -Not -BeNullOrEmpty
            $script:calls | Should -Be 40
        }
        finally { if ($lock) { $lock.Dispose() } }
    }
}

Describe 'Start-WorkerNode' {
    BeforeEach {
        # A real Process, as Stop-Process takes no other; Stop-Process is mocked, so nothing stops.
        $script:fake = Get-Process -Id $PID
        Mock Start-Process -ModuleName ForteFamilyWorker { $script:fake }
        Mock Stop-Process -ModuleName ForteFamilyWorker {}
        $script:startArgs = @{ FilePath = 'node'; ArgumentList = @('worker.mjs'); WorkingDirectory = $script:dir; StandardOutput = 'out.log'; StandardError = 'err.log' }
    }

    It 'returns the started Worker while the task runs' {
        (Start-WorkerNode @script:startArgs -Stopped { $false }).Id | Should -Be $PID
        Should -Invoke Stop-Process -ModuleName ForteFamilyWorker -Times 0
    }

    It 'stops the Worker it just started when the task was stopped meanwhile' {
        Start-WorkerNode @script:startArgs -Stopped { $true } | Should -BeNullOrEmpty
        Should -Invoke Stop-Process -ModuleName ForteFamilyWorker -Times 1 -ParameterFilter { $InputObject.Id -eq $PID }
    }
}

Describe 'Read-WorkerEnvFile' {
    It "reads NAME=value lines as Node does, skipping comments and blank lines" {
        $path = Join-Path $script:dir 'read.env'
        [IO.File]::WriteAllText($path, "# a comment`n`nAI_BASE_URL=http://127.0.0.1:11434/v1`r`nWORKER_TOKEN=`"abc=def`"`n  AI_MODEL = small-model  `n")
        $settings = Read-WorkerEnvFile -Path $path
        $settings.AI_BASE_URL | Should -Be 'http://127.0.0.1:11434/v1'
        $settings.WORKER_TOKEN | Should -Be 'abc=def'
        $settings.AI_MODEL | Should -Be 'small-model'
        $settings.Count | Should -Be 3
    }
}

Describe 'Get-OllamaUrl' {
    It "finds Ollama's address on this machine in the default or a per-kind AI_BASE_URL" {
        Get-OllamaUrl -Settings @{ AI_BASE_URL = 'http://127.0.0.1:11434/v1' } | Should -Be 'http://127.0.0.1:11434'
        Get-OllamaUrl -Settings @{ AI_BASE_URL = 'https://api.example.com/v1'; AI_BASE_URL_CHECK_WORKER = 'http://localhost:11434/v1' } | Should -Be 'http://localhost:11434'
    }

    It 'finds none for a model elsewhere, or another server on this machine' {
        Get-OllamaUrl -Settings @{ AI_BASE_URL = 'https://api.example.com/v1' } | Should -BeNullOrEmpty
        Get-OllamaUrl -Settings @{ AI_BASE_URL = 'http://127.0.0.1:1234/v1' } | Should -BeNullOrEmpty
        Get-OllamaUrl -Settings @{ AI_BASE_URL = 'not a url' } | Should -BeNullOrEmpty
        Get-OllamaUrl -Settings @{} | Should -BeNullOrEmpty
    }
}

Describe 'Restore-OllamaServer' {
    BeforeEach {
        Mock Start-Sleep -ModuleName ForteFamilyWorker {}
        Mock Start-Process -ModuleName ForteFamilyWorker { $script:serving = $script:startWorks }
        Mock Invoke-WebRequest -ModuleName ForteFamilyWorker { if (-not $script:serving) { throw 'Unable to connect to the remote server' } }
        $script:startArgs = @{ Url = 'http://127.0.0.1:11434'; OllamaPath = 'C:\made-up\ollama.exe'; LogPath = (Join-Path $script:dir 'ollama.log') }
    }

    It 'does nothing while the server answers' {
        $script:serving = $true
        Restore-OllamaServer @script:startArgs | Should -BeNullOrEmpty
        Should -Invoke Start-Process -ModuleName ForteFamilyWorker -Times 0
    }

    It 'starts ollama serve when the server is down and does not come back by itself' {
        $script:serving = $false; $script:startWorks = $true
        Restore-OllamaServer @script:startArgs | Should -BeLike "Ollama's server at http://127.0.0.1:11434 was down: started it"
        Should -Invoke Start-Process -ModuleName ForteFamilyWorker -Times 1 -ParameterFilter { $FilePath -eq 'C:\made-up\ollama.exe' -and $ArgumentList -contains 'serve' }
    }

    It 'says when the server still does not answer after the start' {
        $script:serving = $false; $script:startWorks = $false
        Restore-OllamaServer @script:startArgs | Should -BeLike '*did not answer*ollama.log*'
    }

    It 'says when Ollama is not installed, and starts nothing' {
        $script:serving = $false
        Restore-OllamaServer -Url 'http://127.0.0.1:11434' -OllamaPath '' -LogPath 'x' | Should -BeLike '*ollama.exe is not installed*'
        Should -Invoke Start-Process -ModuleName ForteFamilyWorker -Times 0
    }
}

Describe 'Wait-WorkerPause' {
    It 'returns as soon as the task is stopped, and says so' {
        $took = Measure-Command { $result = Wait-WorkerPause -Seconds 60 -Stopped { $true } }
        $result | Should -BeTrue
        $took.TotalSeconds | Should -BeLessThan 5
    }

    It 'waits the whole pause while the task runs' {
        $result = Wait-WorkerPause -Seconds 1 -Stopped { $false }
        $result | Should -BeFalse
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
                Principal = [pscustomobject]@{ UserId = 'HOST\pat'; LogonType = 'Interactive'; RunLevel = 'Limited' }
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
            'it runs as OTHER\pat (Interactive)*'     = { param($t) $t.Principal.UserId = 'OTHER\pat' }
            'it runs with Highest rights*'            = { param($t) $t.Principal.RunLevel = 'Highest' }
        }
        foreach ($case in $cases.GetEnumerator()) {
            @(Get-WorkerTaskDrift -Task (New-Task @{ x = $case.Value }) @script:expected) | Should -BeLike $case.Key
        }
    }
}
