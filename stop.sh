#!/usr/bin/env bash
set -Eeuo pipefail

SCRIPT_DIR="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd -P)"
cd "$SCRIPT_DIR"

command -v node >/dev/null 2>&1 || {
    echo "stop.sh: node is required." >&2
    exit 1
}

RUNTIME_DIR="${FARM_RUNTIME_DIR:-$SCRIPT_DIR/runtime}"
if [[ ! -f "$SCRIPT_DIR/packages/session-contract/dist/index.js" && ! -f "$RUNTIME_DIR/session-host.lock" && ! -f "$RUNTIME_DIR/active-releases.json" ]]; then
    echo "Usage: bash ./stop.sh <backend|host|all>" >&2
    echo "stop.sh: packages/session-contract/dist/index.js not built; nothing to stop." >&2
    exit 1
fi

exec node "$SCRIPT_DIR/tools/service-control.mjs" stop "$@"
