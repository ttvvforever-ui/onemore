#!/usr/bin/env bash
# Run the language → plan → offboard track → feedback loop against a running SITL.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

if [[ ! -x "$ROOT/.venv/bin/python" ]]; then
  "$ROOT/scripts/setup_host.sh"
fi

ARTIFACTS="${ONEMORE_ARTIFACTS:-$ROOT/artifacts/runtime}"
mkdir -p "$ARTIFACTS"
export PYTHONPATH="$ROOT/src${PYTHONPATH:+:$PYTHONPATH}"
export ONEMORE_ARTIFACTS="$ARTIFACTS"

"$ROOT/.venv/bin/python" -m onemore.closed_loop \
  --artifacts "$ARTIFACTS" \
  "$@"
