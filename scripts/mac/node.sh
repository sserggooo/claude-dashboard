# Shared by Setup.command, Start.command and Stop.command (sourced). Finds Node.js 24 or newer and puts its path into NODE.
# Programs opened from the Finder or at login get a short PATH without Homebrew, so the usual places are looked at too.
PATH="${PATH:-/usr/bin:/bin}:/usr/sbin:/opt/homebrew/bin:/usr/local/bin:$HOME/.local/bin:$HOME/.volta/bin"
export PATH
NEED=24

dash_find_node() {
  NODE='' FOUND=''
  for candidate in "$(command -v node)" /opt/homebrew/bin/node /usr/local/bin/node "$HOME/.volta/bin/node" "$HOME"/.nvm/versions/node/*/bin/node; do
    [ -x "$candidate" ] || continue
    version=$("$candidate" --version 2>/dev/null) || continue
    major=${version#v}
    major=${major%%.*}
    case $major in '' | *[!0-9]*) continue ;; esac
    FOUND=$version
    if [ "$major" -ge "$NEED" ]; then NODE=$candidate; return 0; fi
  done
  return 1
}

# Both languages at once: the texts of the page and of Setup need Node.js to be read.
dash_no_node() {
  en="Claude Dashboard needs Node.js $NEED or newer${FOUND:+ (found: $FOUND)}. Download the LTS version from https://nodejs.org, install it, then try again."
  uk="Claude Dashboard потребує Node.js $NEED або новішої${FOUND:+ (знайдено: $FOUND)}. Завантаж версію LTS з https://nodejs.org, встанови її та спробуй ще раз."
  printf '\n%s\n\n%s\n' "$en" "$uk"
  case " $* " in *' --alert '*)
    DASH_BODY="$en

$uk" /usr/bin/osascript -e 'display alert "Claude Dashboard" message (system attribute "DASH_BODY")' >/dev/null 2>&1 ;;
  esac
}
