#!/usr/bin/env bash
# Turns the Tropical Hub skills on in the project of the current folder. Run it once in each clone.
#   curl -fsSL https://raw.githubusercontent.com/TropicalHubTech/th-kit/main/plugins/enable.sh | bash
# In a project that already has them, it only installs the plugin on this machine.
set -euo pipefail

for tool in git claude jq; do
  command -v "$tool" >/dev/null || { echo "Falta instalar: $tool" >&2; exit 1; }
done
root="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "Rode dentro do repositório do projeto." >&2; exit 1; }
cd "$root"

settings=.claude/settings.json
source="${TH_MARKETPLACE:-TropicalHubTech/th-kit}"
export CLAUDE_CODE_PLUGIN_PREFER_HTTPS="${CLAUDE_CODE_PLUGIN_PREFER_HTTPS:-1}"

claude plugin marketplace add "$source" --scope project </dev/null
claude plugin install th@tropicalhub --scope project </dev/null

# A marketplace that is not Anthropic's only updates by itself when the settings say so.
updated="$(jq '.extraKnownMarketplaces.tropicalhub.autoUpdate = true' "$settings")"
printf '%s\n' "$updated" >"$settings"

if git check-ignore -q "$settings"; then
  echo "Atenção: o .gitignore deste projeto esconde $settings. Libere esse arquivo, senão os outros devs não recebem."
elif [ -n "$(git status --porcelain -- "$settings")" ]; then
  echo "Falta comitar $settings: é ele que leva as skills aos outros devs."
fi
echo "Pronto. Reabra o Claude Code neste projeto."
