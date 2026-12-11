#!/usr/bin/env bash
# ScreenCast Global Pro - double-click (macOS) or run (Linux) to start the whole website on this computer.
# Needs Node.js 22 or newer (https://nodejs.org). First run needs internet and takes a few minutes.
cd "$(dirname "$0")" || exit 1
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js is not installed. Install the LTS version from https://nodejs.org and run this again."
  (command -v open >/dev/null && open https://nodejs.org/en/download) || (command -v xdg-open >/dev/null && xdg-open https://nodejs.org/en/download) >/dev/null 2>&1
  read -r -p "Press Enter to close..." _
  exit 1
fi
node tools/launcher/start.mjs "$@"
