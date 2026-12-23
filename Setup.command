#!/bin/sh
# Mac: double-click me first. Checks what is needed, makes the program icon, starts the dashboard. Can be run again any time.
# If macOS does not let you open it, type "sh " in Terminal, drag this file into the window and press Enter.
here=$(cd "$(dirname "$0")" && pwd) || exit 1
if [ ! -f "$here/scripts/mac/node.sh" ] || [ ! -f "$here/scripts/mac/setup.mjs" ]; then
  echo "Some files are missing: unpack the whole ZIP first. / Бракує файлів: спочатку розпакуй увесь ZIP."
  exit 1
fi
. "$here/scripts/mac/node.sh"
if ! dash_find_node; then
  dash_no_node
  # Homebrew is there: it can do the work, but only after a typed yes.
  brew=$(command -v brew) || exit 1
  case " $* " in *' --yes '* | *' --check-only '*) exit 1 ;; esac
  printf '\nInstall it now with Homebrew? / Встановити зараз через Homebrew?  1 = yes / так, 2 = no / ні  [Enter = 2]: '
  read -r answer
  [ "$answer" = 1 ] || exit 1
  "$brew" install node
  dash_find_node || { dash_no_node; exit 1; }
fi
exec "$NODE" "$here/scripts/mac/setup.mjs" "$@"
