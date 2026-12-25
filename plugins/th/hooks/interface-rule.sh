#!/usr/bin/env bash
# PreToolUse hook (Edit|Write): the first interface file edited in a session brings the interface rule along.
# A plugin cannot ship path-scoped rules, so this stands in for one.
command -v jq >/dev/null 2>&1 || exit 0
input="$(cat)"
case "$(jq -r '.tool_input.file_path // empty' <<<"$input" 2>/dev/null)" in
  *.tsx | *.jsx | *.scss | *.css) ;;
  *) exit 0 ;;
esac
# A subagent has a context of its own, so it gets the rule once too.
key="$(jq -r '"\(.session_id // "none")-\(.agent_id // "main")"' <<<"$input" | tr -cd 'A-Za-z0-9-')"
seen="${XDG_RUNTIME_DIR:-/tmp}/th-interface-rule-$(id -u)"
mkdir -p "$seen" 2>/dev/null || exit 0
[ -e "$seen/$key" ] && exit 0
: >"$seen/$key"
jq -n --rawfile rule "$(dirname "$0")/../rules/interface.md" \
  '{hookSpecificOutput: {hookEventName: "PreToolUse", additionalContext: ($rule | sub("^---\n.*?\n---\n+"; ""; "m"))}}'
