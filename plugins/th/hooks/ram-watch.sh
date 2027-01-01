#!/usr/bin/env bash
# Global hook: tells the agent how much RAM is available, but only when it is getting low.
# Silent when memory is fine (no context noise). Wired to PreToolUse and UserPromptSubmit.
# Levels (MemAvailable): <6 GB warning, <2.5 GB critical, <1 GB emergency.

# Linux: /proc/meminfo. macOS: vm_stat (an approximation). Without jq, exits in silence.
command -v jq >/dev/null 2>&1 || exit 0

event="PreToolUse"
if [ ! -t 0 ]; then
  input="$(cat)"
  parsed="$(printf '%s' "$input" | jq -r '.hook_event_name // empty' 2>/dev/null)"
  [ -n "$parsed" ] && event="$parsed"
fi

avail_mb=""
total_mb=""
swap_used_mb=0
if [ -r /proc/meminfo ]; then
  avail_kb="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
  [ -z "$avail_kb" ] && exit 0
  avail_mb=$((avail_kb / 1024))
  total_mb=$(($(awk '/^MemTotal:/ {print $2}' /proc/meminfo) / 1024))
  swap_used_mb=$(awk '/^SwapTotal:/ {t=$2} /^SwapFree:/ {f=$2} END {print int((t-f)/1024)}' /proc/meminfo)
elif command -v vm_stat >/dev/null 2>&1 && command -v sysctl >/dev/null 2>&1; then
  page_size="$(sysctl -n hw.pagesize 2>/dev/null || echo 4096)"
  total_bytes="$(sysctl -n hw.memsize 2>/dev/null || echo 0)"
  total_mb=$((total_bytes / 1024 / 1024))
  pages="$(vm_stat | awk '
    /Pages free/ {free=$NF}
    /Pages inactive/ {inactive=$NF}
    /Pages speculative/ {spec=$NF}
    END {
      gsub(/\./, "", free); gsub(/\./, "", inactive); gsub(/\./, "", spec)
      print free + inactive + spec
    }')"
  [ -z "$pages" ] && exit 0
  avail_mb=$((pages * page_size / 1024 / 1024))
else
  exit 0
fi

level=""
if [ "$avail_mb" -lt 1024 ]; then
  level="emergency"
elif [ "$avail_mb" -lt 2560 ]; then
  level="critical"
elif [ "$avail_mb" -lt 6144 ]; then
  level="warning"
else
  exit 0
fi

# Throttle the mild warning to once per minute; critical and emergency always print.
if [ "$level" = "warning" ]; then
  stamp="${XDG_RUNTIME_DIR:-/tmp}/claude-ram-watch.stamp"
  now="$(date +%s)"
  last="$(cat "$stamp" 2>/dev/null || echo 0)"
  [ $((now - last)) -lt 60 ] && exit 0
  echo "$now" >"$stamp"
fi

top_users="$(ps -eo rss,comm --sort=-rss 2>/dev/null | head -6 | awk 'NR>1 {printf "%s (%d MB); ", $2, $1/1024}')"

case "$level" in
  warning)
    msg="RAM: only ${avail_mb} MB available of ${total_mb} MB (swap used: ${swap_used_mb} MB). Memory is getting low: do not start new heavy jobs in parallel (builds, full test suites, many subagents); finish what is running first."
    ;;
  critical)
    msg="RAM CRITICAL: only ${avail_mb} MB available of ${total_mb} MB (swap used: ${swap_used_mb} MB). Run tests with 1 worker, no new subagents, no parallel builds, no browser/E2E until memory recovers. Biggest users: ${top_users}"
    ;;
  emergency)
    msg="RAM EMERGENCY: only ${avail_mb} MB available of ${total_mb} MB (swap used: ${swap_used_mb} MB). STOP heavy work now (builds, tests, E2E, subagents, dev servers you started). Stop background tasks that already did their job, check 'free -m', and tell the user before continuing. Biggest users: ${top_users}"
    ;;
esac

jq -n --arg event "$event" --arg msg "$msg" \
  '{hookSpecificOutput: {hookEventName: $event, additionalContext: $msg}}'
