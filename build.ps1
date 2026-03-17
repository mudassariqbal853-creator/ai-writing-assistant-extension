$ErrorActionPreference = "Stop"

if (-not $env:OPENAI_API_KEY) {
  throw "OPENAI_API_KEY is not set. Example: `$env:OPENAI_API_KEY='sk-...'; .\build.ps1"
}

$root = Split-Path -Parent $MyInvocation.MyCommand.Path
$sourceDir = Join-Path $root "extension"
$distDir = Join-Path $root "dist\extension"

if (Test-Path $distDir) {
  Remove-Item $distDir -Recurse -Force
}

New-Item -ItemType Directory -Path $distDir | Out-Null
Copy-Item -Path (Join-Path $sourceDir "*") -Destination $distDir -Recurse -Force

$backgroundPath = Join-Path $distDir "background.js"
$backgroundContent = Get-Content -Path $backgroundPath -Raw
$safeKey = $env:OPENAI_API_KEY.Replace("`"", "\`"")
$backgroundContent = $backgroundContent.Replace("__OPENAI_API_KEY__", $safeKey)

if ($env:STRIPE_PAYMENT_LINK) {
  $safeStripe = $env:STRIPE_PAYMENT_LINK.Replace("`"", "\`"")
  $backgroundContent = $backgroundContent.Replace("__STRIPE_PAYMENT_LINK__", $safeStripe)
}

if ($env:PRO_ACCESS_CODE) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try {
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($env:PRO_ACCESS_CODE)
    $hashBytes = $sha.ComputeHash($bytes)
    $hash = ([System.BitConverter]::ToString($hashBytes)).Replace("-", "").ToLowerInvariant()
    $backgroundContent = $backgroundContent.Replace("__PRO_ACCESS_CODE_HASH__", $hash)
  } finally {
    $sha.Dispose()
  }
}

Set-Content -Path $backgroundPath -Value $backgroundContent -NoNewline

Write-Host "Build complete: $distDir"
