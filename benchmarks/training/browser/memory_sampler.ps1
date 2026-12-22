# Samples the private working set (PROCESS_MEMORY_COUNTERS_EX2.PrivateWorkingSetSize, the same
# quantity as Task Manager's "Memory (private working set)" and the "Working Set - Private" counter)
# of the given process ids every ~100 ms until the stop file exists. Uses K32GetProcessMemoryInfo:
# performance-counter reads were too slow (CIM ~390 ms, PerformanceCounter ~210 ms per sample).
# One CSV line per sample:  elapsed_ms,pid:bytes;pid:bytes;...
param([Parameter(Mandatory = $true)][string]$Pids, [Parameter(Mandatory = $true)][string]$Out, [Parameter(Mandatory = $true)][string]$Stop)
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class PrivateWs {
  [StructLayout(LayoutKind.Sequential)]
  public struct PMC_EX2 {
    public uint cb; public uint PageFaultCount; public UIntPtr PeakWorkingSetSize; public UIntPtr WorkingSetSize;
    public UIntPtr QuotaPeakPagedPoolUsage; public UIntPtr QuotaPagedPoolUsage; public UIntPtr QuotaPeakNonPagedPoolUsage;
    public UIntPtr QuotaNonPagedPoolUsage; public UIntPtr PagefileUsage; public UIntPtr PeakPagefileUsage; public UIntPtr PrivateUsage;
    public UIntPtr PrivateWorkingSetSize; public ulong SharedCommitUsage;
  }
  [DllImport("kernel32.dll", SetLastError = true)] static extern IntPtr OpenProcess(uint access, bool inherit, int pid);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError = true)] static extern bool K32GetProcessMemoryInfo(IntPtr h, out PMC_EX2 c, uint cb);
  public static IntPtr Open(int pid) { return OpenProcess(0x1000, false, pid); }
  public static long Read(IntPtr h) {
    PMC_EX2 c; uint size = (uint)Marshal.SizeOf(typeof(PMC_EX2));
    if (h == IntPtr.Zero || !K32GetProcessMemoryInfo(h, out c, size)) return -1;
    return (long)c.PrivateWorkingSetSize.ToUInt64();
  }
}
"@
$handles = @{}
foreach ($procId in ($Pids.Split(',') | ForEach-Object { [int]$_ })) { $handles[$procId] = [PrivateWs]::Open($procId) }
$watch = [Diagnostics.Stopwatch]::StartNew()
$writer = New-Object System.IO.StreamWriter($Out, $true)
while (-not (Test-Path -LiteralPath $Stop)) {
  $parts = foreach ($procId in $handles.Keys) { $v = [PrivateWs]::Read($handles[$procId]); if ($v -ge 0) { "${procId}:$v" } }
  $writer.WriteLine("$($watch.ElapsedMilliseconds)," + ($parts -join ';')); $writer.Flush()
  Start-Sleep -Milliseconds 100
}
$writer.Close()
