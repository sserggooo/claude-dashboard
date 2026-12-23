#!/bin/sh
# Mac: opens the dashboard.
here=$(cd "$(dirname "$0")" && pwd) || exit 1
. "$here/scripts/mac/node.sh"
dash_find_node || { dash_no_node "$@"; exit 1; }
exec "$NODE" "$here/scripts/mac/start.mjs" "$@"
