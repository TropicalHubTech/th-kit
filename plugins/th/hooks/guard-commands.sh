#!/usr/bin/env bash
# PreToolUse hook (Bash): refuses commands whose mistake cannot be undone.
# Exit 2 blocks the call and hands the reason to whoever ran it; anything else lets it through.
# Prose rules are read by the model; this one holds even when the session runs unattended.

command -v jq >/dev/null 2>&1 || exit 0
cmd="$(jq -r '.tool_input.command // empty' 2>/dev/null)"
[ -n "$cmd" ] || exit 0

block() {
  printf 'Bloqueado: %s\n' "$1" >&2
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
      block "push forçado reescreve histórico remoto. Faça merge ou um commit novo." ;;
    "gh pr merge"*"--admin"*)
      block "merge com --admin passa por cima das proteções da branch." ;;
    "gh pr merge"*"--squash"* | "gh pr merge"*" -s"*)
      block "merge nunca é squash: use --merge ou --rebase." ;;
    "pkill -f"* | "pkill "*" -f"*)
      block "pkill -f casa processos de outras sessões. Encerre pelo PID." ;;
    "docker volume rm"* | "docker volume prune"* | "docker system prune"*)
      block "apagar volume do Docker perde o banco de alguém. Remova só o contêiner seu, pelo nome." ;;
  esac
  # rm whose target carries a glob or an unguarded variable.
  if [[ "$part" =~ ^(sudo[[:space:]]+)?rm[[:space:]] ]]; then
    targets="$(printf '%s' "$part" | sed -E 's/^(sudo[[:space:]]+)?rm[[:space:]]+//; s/(^|[[:space:]])-[[:alpha:]-]+//g; s/\$\{[A-Za-z_][A-Za-z0-9_]*:\?\}/GUARDED/g')"
    if [[ "$targets" == *'*'* || "$targets" == *'?'* || "$targets" =~ \$\{?[A-Za-z_][A-Za-z0-9_]*\}?(/|$|[[:space:]|\"]) ]]; then
      block "rm com glob ou variável no alvo. Apague nomes literais ou use \"\${DIR:?}\"/arquivo."
    fi
  fi
done < <(printf '%s\n' "$cmd" | sed -E 's/(&&|\|\||;|\|)/\n/g')
exit 0
