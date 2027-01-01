#!/usr/bin/env bash
# SessionStart hook: tells the agent which @tropicalhub/* kits of this project have a newer version on npm.
# It asks npm at most once a day per clone and is silent when everything is current, offline or without jq or curl.
# TH_KIT_UPDATES=0 turns it off.
[ "${TH_KIT_UPDATES:-1}" = 0 ] && exit 0
command -v jq >/dev/null 2>&1 && command -v curl >/dev/null 2>&1 || exit 0
root="$(git rev-parse --show-toplevel 2>/dev/null)" && cd "$root" || exit 0

cache="${XDG_CACHE_HOME:-$HOME/.cache}/tropical-hub"
stamp="$cache/kit-updates-$(printf '%s' "$root" | cksum | cut -d' ' -f1)"
today="$(date +%F)"
[ "$(cat "$stamp" 2>/dev/null)" = "$today" ] && exit 0

# One line per kit and version in use: "<package> <version>". Links to a local copy (workspace:, link:, file:) are left out.
used="$(
  git ls-files -- 'package.json' '**/package.json' | while IFS= read -r manifest; do
    dir="$(dirname "$manifest")"
    jq -r '(.dependencies // {}) + (.devDependencies // {}) | to_entries[]
      | select((.key | test("^@tropicalhub/[a-z0-9-]+$")) and (.value | test("^[~^]?[0-9]+\\.[0-9]+\\.[0-9]+$")))
      | "\(.key) \(.value | ltrimstr("^") | ltrimstr("~"))"' "$manifest" 2>/dev/null |
      while read -r name declared; do
        installed=""
        for modules in "$dir/node_modules" node_modules; do
          installed="$(jq -r '.version // empty' "$modules/$name/package.json" 2>/dev/null)" && [ -n "$installed" ] && break
        done
        echo "$name ${installed:-$declared}"
      done
  done | sort -u
)"
[ -n "$used" ] || exit 0

answers="$(mktemp -d)" || exit 0
trap 'rm -r "${answers:?}"' EXIT
for name in $(printf '%s\n' "$used" | cut -d' ' -f1 | uniq); do
  curl -fsS --max-time 3 "https://registry.npmjs.org/-/package/$name/dist-tags" -o "$answers/${name#*/}" 2>/dev/null &
done
wait

news="" answered=0
while read -r name current; do
  latest="$(jq -r '.latest // empty' "$answers/${name#*/}" 2>/dev/null)"
  [ -n "$latest" ] || continue
  answered=1
  jq -en --arg a "$current" --arg b "$latest" \
    'def parts: split("-")[0] | split(".") | map(tonumber); ($b | parts) > ($a | parts)' >/dev/null 2>&1 || continue
  news="$news- $name $current -> $latest: https://raw.githubusercontent.com/TropicalHubTech/th-kit/main/packages/${name#*/}/CHANGELOG.md
"
done <<<"$used"

# Offline: no stamp, so the next session tries again.
[ "$answered" = 1 ] && mkdir -p "$cache" && printf '%s\n' "$today" >"$stamp"
[ -n "$news" ] || exit 0
printf 'Tropical Hub kits with a new version in this project:\n%s' "$news"
echo "Tell the person in one line, in their language, together with the first answer, and go on with what they asked. Update only with their ok, through the th-update-kits skill."
