#!/usr/bin/env bash
set -euo pipefail
NAME="${PX4_SITL_CONTAINER:-onemore-px4-sitl}"
if command -v docker >/dev/null 2>&1 && docker ps -a --format '{{.Names}}' | grep -qx "$NAME"; then
  docker rm -f "$NAME" >/dev/null
  echo "Stopped $NAME"
else
  echo "No SITL container named $NAME"
fi
