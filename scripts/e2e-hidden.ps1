# Runs the e2e suite on a separate, never-shown Windows desktop so the app windows never appear or take focus.
# Usage: npm run test:e2e:hidden   (extra args go to playwright, e.g. -- -g "split")
# The log is printed at the end; the exit code is playwright's.
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$PlaywrightArgs)

$root = Split-Path -Parent $PSScriptRoot
$log = Join-Path ([System.IO.Path]::GetTempPath()) ("wt-e2e-" + [guid]::NewGuid().ToString('N').Substring(0, 8) + ".log")
$extra = ($PlaywrightArgs | ForEach-Object { if ($_ -match '\s') { '"' + $_ + '"' } else { $_ } }) -join ' '

Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class WtHiddenDesktop {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  struct STARTUPINFO { public int cb; public string lpReserved; public string lpDesktop; public string lpTitle; public int dwX, dwY, dwXSize, dwYSize, dwXCountChars, dwYCountChars, dwFillAttribute, dwFlags; public short wShowWindow, cbReserved2; public IntPtr lpReserved2, hStdInput, hStdOutput, hStdError; }
  [StructLayout(LayoutKind.Sequential)]
  struct PROCESS_INFORMATION { public IntPtr hProcess, hThread; public int dwProcessId, dwThreadId; }
  [DllImport("user32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern IntPtr CreateDesktop(string name, IntPtr device, IntPtr mode, int flags, uint access, IntPtr sa);
  [DllImport("user32.dll")] static extern bool CloseDesktop(IntPtr h);
  [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
  static extern bool CreateProcess(string app, string cmd, IntPtr pa, IntPtr ta, bool inherit, uint flags, IntPtr env, string cwd, ref STARTUPINFO si, out PROCESS_INFORMATION pi);
  [DllImport("kernel32.dll")] static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll")] static extern bool GetExitCodeProcess(IntPtr h, out uint code);
  [DllImport("kernel32.dll")] static extern bool CloseHandle(IntPtr h);
  public static int Run(string cmd, string cwd) {
    string name = "wt-e2e-" + Guid.NewGuid().ToString("N").Substring(0, 8);
    IntPtr desk = CreateDesktop(name, IntPtr.Zero, IntPtr.Zero, 0, 0x10000000, IntPtr.Zero);
    if (desk == IntPtr.Zero) throw new Exception("CreateDesktop failed: " + Marshal.GetLastWin32Error());
    try {
      var si = new STARTUPINFO(); si.cb = Marshal.SizeOf(si); si.lpDesktop = "WinSta0\\" + name;
      PROCESS_INFORMATION pi;
      if (!CreateProcess(null, cmd, IntPtr.Zero, IntPtr.Zero, false, 0x08000000, IntPtr.Zero, cwd, ref si, out pi))
        throw new Exception("CreateProcess failed: " + Marshal.GetLastWin32Error());
      WaitForSingleObject(pi.hProcess, 0xFFFFFFFF);
      uint code; GetExitCodeProcess(pi.hProcess, out code);
      CloseHandle(pi.hThread); CloseHandle(pi.hProcess);
      return (int)code;
    } finally { CloseDesktop(desk); }
  }
}
"@

$cmd = "cmd.exe /d /c npx playwright test -c tests/e2e/playwright.config.ts $extra > `"$log`" 2>&1"
$code = [WtHiddenDesktop]::Run($cmd, $root)
if ($env:WT_E2E_LOG) { Copy-Item -LiteralPath $log -Destination $env:WT_E2E_LOG -Force }
Get-Content -LiteralPath $log -Encoding UTF8
Remove-Item -LiteralPath $log -ErrorAction SilentlyContinue
exit $code
