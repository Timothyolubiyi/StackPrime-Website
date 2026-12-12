#!/bin/sh
# Installs or upgrades the StackPrime Agent on Linux or macOS.
set -eu

SERVER=""
TOKEN=""

while [ "$#" -gt 0 ]; do
  case "$1" in
    --server)
      [ "$#" -ge 2 ] || { echo "Missing --server value" >&2; exit 2; }
      SERVER="$2"
      shift 2
      ;;
    --token)
      [ "$#" -ge 2 ] || { echo "Missing --token value" >&2; exit 2; }
      TOKEN="$2"
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 2
      ;;
  esac
done

[ "$(id -u)" -eq 0 ] || {
  echo "Run this with sudo." >&2
  exit 1
}

HERE="$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)"
BIN="$(find "$HERE" -maxdepth 1 -type f -name '*-agent' -print -quit)"

[ -n "$BIN" ] || {
  echo "The agent program was not found next to this script." >&2
  exit 1
}

NAME="$(basename "$BIN")"
DEST="/usr/local/bin/$NAME"
OS="$(uname -s)"

case "$OS" in
  Linux|Darwin) ;;
  *) echo "Unsupported operating system: $OS" >&2; exit 1 ;;
esac

SERVICES="$NAME"
if [ "$NAME" = "spfast-agent" ]; then
  SERVICES="$SERVICES spfast-regional-probe spfast-private-probe"
fi

# Detect whether the Device service is already installed.
DEVICE_SERVICE_EXISTS=0

if [ "$OS" = "Linux" ] && systemctl cat "$NAME.service" >/dev/null 2>&1; then
  DEVICE_SERVICE_EXISTS=1
elif [ "$OS" = "Darwin" ] &&
     [ -f "/Library/LaunchDaemons/com.stackprime.$NAME.plist" ]; then
  DEVICE_SERVICE_EXISTS=1
fi

RUNNING=""

stop_service() {
  service_name="$1"

  if [ "$OS" = "Linux" ]; then
    if systemctl is-active --quiet "$service_name.service"; then
      RUNNING="$RUNNING $service_name"
      systemctl stop "$service_name.service"
    fi
  else
    if launchctl print "system/com.stackprime.$service_name" >/dev/null 2>&1; then
      RUNNING="$RUNNING $service_name"
      launchctl bootout "system/com.stackprime.$service_name"
    fi
  fi
}

restart_service() {
  service_name="$1"

  if [ "$OS" = "Linux" ]; then
    systemctl start "$service_name.service"
  else
    plist="/Library/LaunchDaemons/com.stackprime.$service_name.plist"
    if [ -f "$plist" ]; then
      launchctl bootstrap system "$plist"
    fi
  fi
}

restore_services() {
  for service_name in $RUNNING; do
    restart_service "$service_name" || \
      echo "WARNING: Could not restart $service_name" >&2
  done
  RUNNING=""
}

cleanup() {
  restore_services
}

trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
trap 'exit 129' HUP

for service_name in $SERVICES; do
  stop_service "$service_name"
done

install -m 0755 "$BIN" "$DEST"

if [ "$OS" = "Darwin" ]; then
  xattr -d com.apple.quarantine "$DEST" 2>/dev/null || true
fi

echo "Installed $DEST"

if [ -n "$SERVER" ] && [ -n "$TOKEN" ]; then
  if [ "$DEVICE_SERVICE_EXISTS" -eq 1 ]; then
    echo "Existing Device registration preserved; enrolment skipped."
  else
    "$DEST" enrol --server "$SERVER" --token "$TOKEN"
    "$DEST" install-service
  fi
  echo "Device Agent installation completed."
elif [ "$DEVICE_SERVICE_EXISTS" -eq 0 ]; then
  echo
  echo "For Device enrolment, create an enrolment code in the web app and run:"
  echo "  sudo $DEST enrol --server https://app.stackprimeconsulting.com.ng --token <code>"
  echo "  sudo $DEST install-service"
fi

if [ "$NAME" = "spfast-agent" ]; then
  echo
  echo "Existing SP Fast Probe services and configurations are preserved."
fi
