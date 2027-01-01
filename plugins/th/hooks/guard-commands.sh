#!/usr/bin/env bash
# PreToolUse hook (Bash): refuses commands whose mistake cannot be undone.
# Exit 2 blocks the call and hands the reason to whoever ran it; anything else lets it through.
# Prose rules are read by the model; this one holds even when the session runs unattended.

command -v jq >/dev/null 2>&1 || exit 0
cmd="$(jq -r '.tool_input.command // empty' 2>/dev/null)"
[ -n "$cmd" ] || exit 0

block() {
  printf 'Blocked: %s\n' "$1" >&2
  exit 2
}

# Each piece of a compound command is checked on its own.
while IFS= read -r part; do
  part="${part#"${part%%[![:space:]]*}"}"
  [ -n "$part" ] || continue
  # "git -C <dir> push" is still a push.
  part="$(printf '%s' "$part" | sed -E 's/^git[[:space:]]+-C[[:space:]]+[^[:space:]]+/git/')"
  case "$part" in
    "git push"*" --force"* | "git push"*" -f" | "git push"*" -f "* | "git push"*" +"*)
      block "a forced push rewrites remote history. Merge, or make a new commit." ;;
    "gh pr merge"*"--admin"*)
      block "a merge with --admin overrides the protections of the branch." ;;
    "gh pr merge"*"--squash"* | "gh pr merge"*" -s"*)
      block "a merge is never a squash: use --merge or --rebase." ;;
    "pkill -f"* | "pkill "*" -f"*)
      block "pkill -f matches processes of other sessions. End it by PID." ;;
    "docker volume rm"* | "docker volume prune"* | "docker system prune"*)
      block "deleting a Docker volume loses someone's database. Remove only your own container, by name." ;;
  esac
  # rm whose target carries a glob or an unguarded variable.
  if [[ "$part" =~ ^(sudo[[:space:]]+)?rm[[:space:]] ]]; then
    targets="$(printf '%s' "$part" | sed -E 's/^(sudo[[:space:]]+)?rm[[:space:]]+//; s/(^|[[:space:]])-[[:alpha:]-]+//g; s/\$\{[A-Za-z_][A-Za-z0-9_]*:\?\}/GUARDED/g')"
    if [[ "$targets" == *'*'* || "$targets" == *'?'* || "$targets" =~ \$\{?[A-Za-z_][A-Za-z0-9_]*\}?(/|$|[[:space:]|\"]) ]]; then
      block "rm with a glob or variable in the target. Delete literal names or use \"\${DIR:?}\"/file."
    fi
  fi
done < <(printf '%s\n' "$cmd" | sed -E 's/(&&|\|\||;|\|)/\n/g')
exit 0
