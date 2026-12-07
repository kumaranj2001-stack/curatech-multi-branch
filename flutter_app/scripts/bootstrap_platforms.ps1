$ErrorActionPreference = "Stop"

if (-not (Get-Command flutter -ErrorAction SilentlyContinue)) {
  Write-Error "Flutter SDK not found in PATH. Install Flutter 3.22+ first."
}

Push-Location (Split-Path -Parent $PSScriptRoot)
try {
  flutter create --platforms=android,ios,windows,macos,linux --project-name curatech_pharmacy --org com.curatech .
  flutter pub get
  flutter analyze
  flutter test
} finally {
  Pop-Location
}
