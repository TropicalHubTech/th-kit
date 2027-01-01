#!/usr/bin/env bash
# Writes the Tropical Hub skills, rules, agents and hooks into the project of the current folder, or updates them.
# They are committed with the project, so whoever clones it has them in Claude Code, Codex and Grok, installing nothing.
#   curl -fsSL https://raw.githubusercontent.com/TropicalHubTech/th-kit/main/plugins/enable.sh | bash
# The project keeps a copy of this script: bash .agents/th/update.sh
set -euo pipefail

# All in a function: the script replaces its own copy while it runs.
main() {
  local tool root
  for tool in git jq; do
    command -v "$tool" >/dev/null || { echo "Install this first: $tool" >&2; exit 1; }
  done
  root="$(git rev-parse --show-toplevel 2>/dev/null)" || { echo "Run this inside the repository of the project." >&2; exit 1; }
  work="$(mktemp -d)"
  trap 'rm -rf "${work:?}"' EXIT
  git clone --quiet --depth 1 ${TH_KIT_REF:+--branch "$TH_KIT_REF"} \
    "${TH_KIT_SOURCE:-https://github.com/TropicalHubTech/th-kit.git}" "$work/th-kit"
  bash "$work/th-kit/plugins/th/install.sh" "$root" "$@"
}
main "$@"
