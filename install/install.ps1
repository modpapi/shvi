# Installs the shvi CLI (a single exe) into ~\.shvi\bin and the ScriptHook VI SDK it targets.
# Plain ASCII on purpose: `irm | iex` may decode it without a charset.
#   irm shvi.lol/install.ps1 | iex             (also: irm https://github.com/modpapi/shvi/releases/latest/download/install.ps1 | iex)
#   & ([scriptblock]::Create((irm shvi.lol/install.ps1))) -Version 0.1.0      a specific release
# Env: SHVI_CLI_REPO (owner/name of the CLI releases), SHVI_REPO (engine/SDK releases, read by shvi), SHVI_HOME (default ~\.shvi).
param([string]$Version = "")
$ErrorActionPreference = "Stop"

$repo = if ($env:SHVI_CLI_REPO) { $env:SHVI_CLI_REPO } else { "modpapi/shvi" }
$homeDir = if ($env:SHVI_HOME) { $env:SHVI_HOME } else { Join-Path $HOME ".shvi" }
$Version = $Version.TrimStart("v")
$base = if ($Version) { "https://github.com/$repo/releases/download/v$Version" } else { "https://github.com/$repo/releases/latest/download" }

$bin = Join-Path $homeDir "bin"
New-Item -ItemType Directory -Force $bin | Out-Null
$exe = Join-Path $bin "shvi.exe"
Write-Host "> downloading shvi-windows-x64.exe from $base"
Invoke-WebRequest -UseBasicParsing "$base/shvi-windows-x64.exe" -OutFile "$exe.tmp"
Move-Item -Force "$exe.tmp" $exe
$v = (& $exe --version).Trim()
Write-Host "OK shvi $v installed: $exe"
& $exe sdk install

$userPath = [Environment]::GetEnvironmentVariable("Path", "User")
if (-not ($userPath -split ";" | Where-Object { $_ -eq $bin })) {
  [Environment]::SetEnvironmentVariable("Path", "$bin;$userPath", "User")
  Write-Host "Added $bin to your user PATH (open a new terminal)."
}
Write-Host "Next: shvi doctor   then   shvi new"
