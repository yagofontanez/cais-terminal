# Run by PowerShell when Cais opens a terminal, after the user's own profile. It reports where each
# command begins and ends (OSC 133), which is what Cais draws blocks from. ASCII only: Windows
# PowerShell reads anything else differently from PowerShell 7.
$global:CaisState = @{
  Prompt = $function:prompt
  ReadLine = $function:PSConsoleHostReadLine
  Running = $false
}
Remove-Item Env:CAIS_PROFILE -ErrorAction Ignore

function global:prompt {
  $worked = $?
  $last = $global:LASTEXITCODE
  $code = if ($worked) { 0 } elseif ($last) { $last } else { 1 }
  $before = ''
  if ($global:CaisState.Running) { $before = "$([char]27)]133;D;$code$([char]7)" }
  $global:CaisState.Running = $false
  # Windows keeps the folder of a process apart from the one of PowerShell; Cais reads the first
  if ($PWD.Provider.Name -eq 'FileSystem') { [Environment]::CurrentDirectory = $PWD.ProviderPath }
  $global:LASTEXITCODE = $last
  # Gives the user's prompt the same $? it would have seen
  if (-not $worked) { Write-Error 'failed' -ErrorAction Ignore }
  $text = & $global:CaisState.Prompt
  $global:LASTEXITCODE = $last
  "$before$text$([char]27)]133;A$([char]7)"
}

if ($global:CaisState.ReadLine) {
  function global:PSConsoleHostReadLine {
    $line = & $global:CaisState.ReadLine
    if ("$line".Trim()) {
      $command = "$line"
      if ($command.Length -gt 4000) { $command = $command.Substring(0, 4000) + [char]0x2026 }
      $command = [Uri]::EscapeDataString($command)
      $folder = [Uri]::EscapeDataString($PWD.ProviderPath)
      [Console]::Write("$([char]27)]133;C;cmdline_url=$command;cwd=$folder$([char]7)")
      $global:CaisState.Running = $true
    }
    $line
  }
}
