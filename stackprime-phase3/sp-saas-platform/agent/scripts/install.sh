#!/bin/sh
# Installs the StackPrime agent on macOS or Linux. Run with sudo.
#   sudo ./install.sh --server https://app.stackprimeconsulting.com.ng --token spe_xxxxxxxx
set -eu

SERVER=""
TOKEN=""
while [ $# -gt 0 ]; do
  case "$1" in
    --server) SERVER="$2"; shift 2 ;;
    --token)  TOKEN="$2";  shift 2 ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

[ "$(id -u)" -eq 0 ] || { echo "Run this with sudo." >&2; exit 1; }

HERE="$(cd "$(dirname "$0")" && pwd)"
BIN="$(ls "$HERE"/*-agent 2>/dev/null | head -n 1 || true)"
[ -n "$BIN" ] || { echo "The agent program was not found next to this script." >&2; exit 1; }

NAME="$(basename "$BIN")"
DEST="/usr/local/bin/$NAME"
install -m 0755 "$BIN" "$DEST"

# A file downloaded in a browser is quarantined by macOS. The agent is not signed yet, so clear the flag.
if [ "$(uname -s)" = "Darwin" ]; then
  xattr -d com.apple.quarantine "$DEST" 2>/dev/null || true
fi
echo "Installed $DEST"

if [ -n "$SERVER" ] && [ -n "$TOKEN" ]; then
  "$DEST" enrol --server "$SERVER" --token "$TOKEN"
  "$DEST" install-service
  echo "Done. This computer will appear under Devices in the web app within a few minutes."
else
  echo
  echo "Next, in the web app open Devices, create an enrolment code, then run:"
  echo "  sudo $NAME enrol --server https://app.stackprimeconsulting.com.ng --token <code>"
  echo "  sudo $NAME install-service"
fi
