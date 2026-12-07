#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."

if ! command -v flutter >/dev/null 2>&1; then
  echo "Flutter SDK not found in PATH. Install Flutter 3.22+ first." >&2
  exit 1
fi

flutter create --platforms=android,ios,windows,macos,linux --project-name curatech_pharmacy --org com.curatech .
flutter pub get
flutter analyze
flutter test
