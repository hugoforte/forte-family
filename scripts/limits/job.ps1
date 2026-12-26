# Puts the process $Id in a Windows job object, and with it everything it
# starts from then on, also what is started apart from it. Then writes the most
# memory that the job has had, in bytes, twice a second.
#
# This process holds the only handle to the job, and Windows ends every process
# of a job with its last handle: when $Id ends, however it ends, this one does
# too, and nothing of the run is left. Windows itself refuses the job memory
# past $MaxBytes. limited.mjs starts this.
param([Parameter(Mandatory)] [int] $Id, [Parameter(Mandatory)] [long] $MaxBytes)

$ErrorActionPreference = 'Stop'
$kernel = Add-Type -PassThru -Name Job -Namespace Limits -MemberDefinition @'
[DllImport("kernel32.dll", SetLastError = true)] public static extern IntPtr CreateJobObject(IntPtr security, IntPtr name);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool SetInformationJobObject(IntPtr job, int kind, byte[] info, int length);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool QueryInformationJobObject(IntPtr job, int kind, byte[] info, int length, IntPtr returned);
[DllImport("kernel32.dll", SetLastError = true)] public static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
'@
function Assert-Done([bool] $Done) {
    if (-not $Done) { throw [ComponentModel.Win32Exception]::new([Runtime.InteropServices.Marshal]::GetLastWin32Error()) }
}

# JOBOBJECT_EXTENDED_LIMIT_INFORMATION (kind 9) on 64-bit Windows: 144 bytes,
# LimitFlags at 16, JobMemoryLimit at 120, PeakJobMemoryUsed at 136.
$kind = 9
$killOnClose = 0x2000
$limitMemory = 0x200
$info = [byte[]]::new(144)
[BitConverter]::GetBytes([int]($killOnClose -bor $limitMemory)).CopyTo($info, 16)
[BitConverter]::GetBytes($MaxBytes).CopyTo($info, 120)

$process = Get-Process -Id $Id
$job = $kernel::CreateJobObject([IntPtr]::Zero, [IntPtr]::Zero)
Assert-Done ($job -ne [IntPtr]::Zero)
Assert-Done $kernel::SetInformationJobObject($job, $kind, $info, $info.Length)
Assert-Done $kernel::AssignProcessToJobObject($job, $process.Handle)
do {
    Assert-Done $kernel::QueryInformationJobObject($job, $kind, $info, $info.Length, [IntPtr]::Zero)
    [Console]::Out.WriteLine([BitConverter]::ToInt64($info, 136))
} until ($process.WaitForExit(500))
