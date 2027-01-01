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
  printf 'These copies were edited inside the project and the update would erase them:\n%s' "$edited" >&2
  echo "Take the change to TropicalHubTech/th-kit by pull request (skill th-writing-rules) and run again with --force." >&2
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
      echo "Kept the skill of the project: $home/$name"
      continue
    fi
    while IFS= read -r file; do put "$skill$file" "$home/$name/$file"; done < <(cd "$skill" && find . -type f | sed 's|^\./||' | sort)
  done
done
for agent in "$plugin"/agents/*.md; do
  target=".claude/agents/$(basename "$agent")"
  if is_theirs "$target"; then echo "Kept the agent of the project: $target"; else put "$agent" "$target"; fi
done
# Grok reads .claude too: skills, agents, rules and hooks. Codex reads only AGENTS.md, which points at its file.
put "$plugin/instructions/core.md" .claude/rules/th-core.md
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
  echo "# Written by .agents/th/update.sh. Do not edit."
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

## Tropical Hub skills and rules

- **Codex:** before any task, read all of \`.agents/th/codex.md\` and follow it. Claude and Grok already get the same content through \`.claude/rules/\` and \`.grok/rules/\`.
- The skills are in \`.agents/skills/\` (Codex) and \`.claude/skills/\` (Claude and Grok). They are copies of the \`TropicalHubTech/th-kit\` repository: do not edit them here. Improved one? Pull request to \`th-kit\`, through the \`th-writing-rules\` skill.
- **The copies update themselves.** Whoever runs the session runs \`bash .agents/th/update.sh\` at the start of each delivery, with its branch created, if there is one, and before editing, without asking. Something changed: commit only that, separately, on the same branch, and go on. A subagent and a session that only reads do not update. The script refused or failed: go on with the delivery and give the reason in one line, without using \`--force\`.
- Conflict in these copies during a merge: resolve \`AGENTS.md\` and \`.claude/settings.json\`, if they are in it, and run \`bash .agents/th/update.sh --force\`, which rewrites the rest.
- Whatever this file says outside this block wins over the skills.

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
# The skills used to have Portuguese names: what the project itself wrote about one follows its new name.
renames=()
while read -r old new; do
  [ -n "$old" ] && renames+=(-e "s/(^|[^A-Za-z0-9_\/-]|skills\/)$old([^A-Za-z0-9_-]|\$)/\\1$new\\2/g")
done <"$plugin/renamed-skills.txt"
sed -E "${renames[@]}" "$work/agents" >"$work/agents-renamed"
cp "$work/agents-renamed" AGENTS.md

ignored="$({ cat "$work/new"; printf '%s\n' "$lock" "$settings" "$codex" AGENTS.md; } | git check-ignore --stdin | head -5 || true)"
if [ -n "$ignored" ]; then
  printf 'Warning: .gitignore hides files that must be committed, or the other developers will not get them:\n%s\n' "$ignored"
fi
if [ -n "$(git status --porcelain -- .agents .claude .codex .grok AGENTS.md)" ]; then
  echo "Tropical Hub skills written. Commit .agents, .claude, .codex, .grok and AGENTS.md."
else
  echo "Tropical Hub skills were already up to date."
fi
