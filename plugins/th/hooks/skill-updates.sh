#!/usr/bin/env bash
# SessionStart hook: in a project that carries a copy of the skills, tells the agent when th-kit has newer ones, to update by itself.
# It asks GitHub at most once a day per clone and is silent when current, offline or without jq or curl.
# TH_SKILL_UPDATES=0 turns it off.
[ "${TH_SKILL_UPDATES:-1}" = 0 ] && exit 0
command -v jq >/dev/null 2>&1 && command -v curl >/dev/null 2>&1 || exit 0
root="$(git rev-parse --show-toplevel 2>/dev/null)" && cd "$root" || exit 0
current="$(sed -n 's/^version \([0-9a-f]*\).*/\1/p' .agents/th/lock 2>/dev/null)"
[ -n "$current" ] || exit 0

cache="${XDG_CACHE_HOME:-$HOME/.cache}/tropical-hub"
stamp="$cache/skill-updates-$(printf '%s' "$root" | cksum | cut -d' ' -f1)"
today="$(date +%F)"
[ "$(cat "$stamp" 2>/dev/null)" = "$today" ] && exit 0

latest="$(curl -fsS --max-time 5 "${TH_KIT_API:-https://api.github.com/repos/TropicalHubTech/th-kit/contents/plugins}" 2>/dev/null |
  jq -r '.[] | select(.name == "th") | .sha' 2>/dev/null)"
# Offline: no stamp, so the next session tries again.
[ -n "$latest" ] || exit 0
mkdir -p "$cache" && printf '%s\n' "$today" >"$stamp"
[ "$latest" = "$current" ] && exit 0
echo "The Tropical Hub skills written in this project have a new version in th-kit. If this session is going to change files, update on your own, without asking: with the branch of the delivery created, if there is one, and before editing, run \`bash .agents/th/update.sh\` and commit only that, separately. A session that only reads does not update."
