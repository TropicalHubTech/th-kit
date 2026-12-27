#!/usr/bin/env bash
# Copies this plugin into a project, for the three agents. Called by plugins/enable.sh, from a fresh clone.
#   install.sh <project> [--force]    --force overwrites copies edited inside the project
# .agents/th/lock lists every file written, with its hash: only those are ever replaced or removed.
set -euo pipefail

plugin="$(cd "$(dirname "$0")" && pwd)"
cd "$1"
force="${2:-}"
lock=.agents/th/lock
version="$(git -C "$plugin" rev-parse HEAD:./)"
work="$(mktemp -d)"
trap 'rm -rf "${work:?}"' EXIT
touch "$work/old" "$work/new"

# The lock travels with the project: a path outside these folders is not ours.
if [ -f "$lock" ]; then
  tr -d '\r' <"$lock" | sed -n -E 's/^[0-9a-f]{40,64} //p' |
    grep -E '^\.(agents/(skills|th)|claude/(skills|agents|rules|hooks/th)|grok/rules)/' |
    grep -vE '(^|/)\.\.(/|$)' >"$work/old" || true
fi

edited=""
while IFS= read -r path; do
  [ -f "$path" ] || continue
  grep -qxF "$(git hash-object -- "$path") $path" <(tr -d '\r' <"$lock") || edited="$edited  $path
"
done <"$work/old"
if [ -n "$edited" ] && [ "$force" != --force ]; then
  printf 'Estas cópias foram editadas dentro do projeto e a atualização as apagaria:\n%s' "$edited" >&2
  echo "Leve a mudança por pull request ao TropicalHubTech/th-kit (skill th-escrever-regras) e rode de novo com --force." >&2
  exit 1
fi

put() { # <source> <target>
  mkdir -p "$(dirname "$2")"
  cp "$1" "$2"
  printf '%s\n' "$2" >>"$work/new"
}

# A file the project already had under the same name stays: the project wins.
is_theirs() { [ -e "$1" ] && ! awk -v path="$1" '$0 == path || index($0, path "/") == 1 { found = 1 } END { exit !found }' "$work/old"; }

for skill in "$plugin"/skills/*/; do
  name="$(basename "$skill")"
  for home in .agents/skills .claude/skills; do
    if is_theirs "$home/$name"; then
      echo "Mantida a skill do projeto: $home/$name"
      continue
    fi
    while IFS= read -r file; do put "$skill$file" "$home/$name/$file"; done < <(cd "$skill" && find . -type f | sed 's|^\./||' | sort)
  done
done
for agent in "$plugin"/agents/*.md; do
  target=".claude/agents/$(basename "$agent")"
  if is_theirs "$target"; then echo "Mantido o agente do projeto: $target"; else put "$agent" "$target"; fi
done
# Grok reads .claude too: skills, agents, rules and hooks. Codex reads only AGENTS.md, which points at its file.
put "$plugin/instructions/core.md" .claude/rules/th-nucleo.md
put "$plugin/instructions/claude.md" .claude/rules/th-claude.md
put "$plugin/rules/interface.md" .claude/rules/th-interface.md
put "$plugin/instructions/grok.md" .grok/rules/th-grok.md
put "$plugin/instructions/built/codex.md" .agents/th/codex.md
put "$plugin/HUBSPOT-SKILLS-LICENSE" .agents/th/HUBSPOT-SKILLS-LICENSE
put "$plugin/../enable.sh" .agents/th/update.sh
for hook in "$plugin"/hooks/*.sh; do
  # The rule of this one is a path rule here.
  [ "$(basename "$hook")" = interface-rule.sh ] || put "$hook" ".claude/hooks/th/$(basename "$hook")"
done

while IFS= read -r path; do
  grep -qxF "$path" "$work/new" && continue
  rm -f -- "${path:?}"
  rmdir -p -- "$(dirname "$path")" 2>/dev/null || true
done <"$work/old"

{
  echo "# Escrito por .agents/th/update.sh. Não edite."
  echo "version $version"
  paste -d ' ' <(git hash-object --stdin-paths <"$work/new") "$work/new"
} >"$lock"

settings=.claude/settings.json
[ -s "$settings" ] || echo '{}' >"$settings"
jq --slurpfile plugin "$plugin/hooks/hooks.json" '
  def without(test): map(.hooks |= map(select(.command // "" | test | not))) | map(select(.hooks | length > 0));
  ($plugin[0].hooks
    | map_values(without(contains("/instructions/") or contains("interface-rule.sh")))
    | walk(if type == "string" then gsub("\\$\\{CLAUDE_PLUGIN_ROOT\\}/hooks/"; "${CLAUDE_PROJECT_DIR}/.claude/hooks/th/") else . end)
  ) as $ours
  | .hooks = (((.hooks // {}) | map_values(without(contains(".claude/hooks/th/")))) as $theirs
    | reduce ($ours | to_entries[]) as $event ($theirs; .[$event.key] += $event.value))
  | del(.enabledPlugins["th@tropicalhub"])
  | if .enabledPlugins == {} or .enabledPlugins == null then del(.enabledPlugins) else . end
' "$settings" >"$work/settings.json"
cp "$work/settings.json" "$settings"

# Codex lists skills by name only, unless told otherwise, and the description is what tells it when to use one.
codex=.codex/config.toml
if ! grep -qs omit_skill_descriptions "$codex"; then
  mkdir -p .codex
  touch "$codex"
  if grep -qE '^\[features\]' "$codex"; then
    awk '{ print } /^\[features\]/ { print "omit_skill_descriptions = false" }' "$codex" >"$work/codex.toml"
  else
    { cat "$codex"; [ ! -s "$codex" ] || echo; printf '[features]\nomit_skill_descriptions = false\n'; } >"$work/codex.toml"
  fi
  cp "$work/codex.toml" "$codex"
fi

start='<!-- th-kit:start -->' end='<!-- th-kit:end -->'
[ -f AGENTS.md ] || printf '# %s\n' "$(basename "$PWD")" >AGENTS.md
cat >"$work/block" <<EOF
$start

## Skills e regras da Tropical Hub

- **Codex:** antes de qualquer tarefa, leia \`.agents/th/codex.md\` inteiro e siga. Claude e Grok já recebem o mesmo conteúdo por \`.claude/rules/\` e \`.grok/rules/\`.
- As skills estão em \`.agents/skills/\` (Codex) e \`.claude/skills/\` (Claude e Grok). São cópias do repositório \`TropicalHubTech/th-kit\`: não as edite aqui. Melhorou uma? Pull request no \`th-kit\`, pela skill \`th-escrever-regras\`.
- **As cópias se atualizam sozinhas.** Quem conduz a sessão roda \`bash .agents/th/update.sh\` ao começar cada entrega, com a branch dela criada, se houver, e antes de editar, sem pedir ok. Mudou algo: comite só isso, à parte, na mesma branch, e siga. Subagente e sessão que só lê não atualizam. O script recusou ou falhou: siga com a entrega e diga o motivo em uma linha, sem usar \`--force\`.
- Conflito nessas cópias num merge: resolva \`AGENTS.md\` e \`.claude/settings.json\`, se estiverem nele, e rode \`bash .agents/th/update.sh --force\`, que regrava o resto.
- O que este arquivo disser fora deste bloco vence as skills.

$end
EOF
if grep -qF "$start" AGENTS.md && grep -qF "$end" AGENTS.md; then
  awk -v start="$start" -v end="$end" -v block="$work/block" '
    index($0, start) { while ((getline line < block) > 0) print line; inside = 1 }
    !inside { print }
    index($0, end) { inside = 0 }' AGENTS.md >"$work/agents"
else
  { cat AGENTS.md; echo; cat "$work/block"; } >"$work/agents"
fi
cp "$work/agents" AGENTS.md

ignored="$({ cat "$work/new"; printf '%s\n' "$lock" "$settings" "$codex" AGENTS.md; } | git check-ignore --stdin | head -5 || true)"
if [ -n "$ignored" ]; then
  printf 'Atenção: o .gitignore esconde arquivos que precisam ir no commit, senão os outros devs não recebem:\n%s\n' "$ignored"
fi
if [ -n "$(git status --porcelain -- .agents .claude .codex .grok AGENTS.md)" ]; then
  echo "Skills da Tropical Hub gravadas. Comite .agents, .claude, .codex, .grok e AGENTS.md."
else
  echo "Skills da Tropical Hub já estavam em dia."
fi
