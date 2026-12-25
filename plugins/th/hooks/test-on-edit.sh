#!/usr/bin/env bash
# PostToolUse hook (Edit|Write): runs only the tests paired with the edited file,
# by name or, without one, those of its package that import it.
# Silent when they pass or when there is nothing to run. On failure it exits 2,
# which, with asyncRewake, hands a short summary to whoever made the edit.
# Turn off with TH_TEST_ON_EDIT=0.

[ "${TH_TEST_ON_EDIT:-1}" = "0" ] && exit 0
command -v jq >/dev/null 2>&1 || exit 0

input="$(cat)"
# A subagent runs its own gates, and an async wake-up would reach the main session
# instead of it, racing the agent's own run of the same test.
[ -n "$(printf '%s' "$input" | jq -r '.agent_id // empty' 2>/dev/null)" ] && exit 0
file="$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty' 2>/dev/null)"
case "$file" in
  *.d.ts) exit 0 ;;
  *.ts | *.tsx | *.js | *.jsx | *.mjs) ;;
  *) exit 0 ;;
esac
case "$file" in */node_modules/* | */e2e/* | */dist/* | */.next/*) exit 0 ;; esac
[ -f "$file" ] || exit 0

# Same floor as ram-watch: below 2.5 GB nothing heavy starts by itself.
if [ -r /proc/meminfo ]; then
  avail_kb="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
  [ "${avail_kb:-0}" -lt 2621440 ] && exit 0
fi

# Nearest package, and the repository root that holds the lockfile.
package_dir="$(dirname "$file")"
while [ "$package_dir" != "/" ] && [ ! -f "$package_dir/package.json" ]; do
  package_dir="$(dirname "$package_dir")"
done
[ -f "$package_dir/package.json" ] || exit 0
root="$package_dir"
while [ "$root" != "/" ] && [ ! -f "$root/bun.lock" ] && [ ! -f "$root/package-lock.json" ] \
  && [ ! -f "$root/pnpm-lock.yaml" ] && [ ! -f "$root/yarn.lock" ]; do
  root="$(dirname "$root")"
done
[ "$root" = "/" ] && exit 0

name="$(basename "$file")"
stem="${name%.*}"
tests=()
case "$name" in
  *.test.* | *.spec.*) tests=("$file") ;;
  *)
    while IFS= read -r found; do tests+=("$found"); done < <(
      find "$package_dir" \( -name node_modules -o -name dist -o -name .next -o -name e2e \) -prune \
        -o -type f \( -name "$stem.test.*" -o -name "$stem.spec.*" \) -print 2>/dev/null | head -5
    )
    # No test of the same name: the ones of the package that import the file itself.
    if [ "${#tests[@]}" -eq 0 ] && [ "$stem" != "index" ]; then
      while IFS= read -r found; do tests+=("$found"); done < <(
        grep -rlE --include='*.test.*' --include='*.spec.*' \
          --exclude-dir=node_modules --exclude-dir=dist --exclude-dir=.next --exclude-dir=e2e \
          "from ['\"][^'\"]*/${stem//./\\.}(\.[jt]sx?)?['\"]" "$package_dir" 2>/dev/null | head -3
      )
    fi
    ;;
esac
[ "${#tests[@]}" -eq 0 ] && exit 0

uses() { jq -e --arg n "$1" '(.dependencies[$n] // .devDependencies[$n]) != null' "$2" >/dev/null 2>&1; }
if uses vitest "$package_dir/package.json" || uses vitest "$root/package.json"; then
  runner=(npx --no-install vitest run)
elif uses jest "$package_dir/package.json" || uses jest "$root/package.json"; then
  runner=(npx --no-install jest)
elif [ -f "$root/bun.lock" ]; then
  runner=(bun test)
else
  exit 0
fi

# A burst of edits to one file runs once, after the last of them.
state="${XDG_RUNTIME_DIR:-/tmp}/claude-test-on-edit"
mkdir -p "$state" 2>/dev/null || exit 0
key="$(printf '%s' "$file" | cksum | cut -d' ' -f1)"
token="$$-$(date +%s%N)"
printf '%s' "$token" >"$state/$key"
sleep "${TH_TEST_ON_EDIT_DELAY:-3}"
[ "$(cat "$state/$key" 2>/dev/null)" = "$token" ] || exit 0

workdir="$package_dir"
[ "${runner[0]}" = "bun" ] && workdir="$root"
output="$(cd "$workdir" && nice -n 10 timeout 90 "${runner[@]}" "${tests[@]}" 2>&1)"
status=$?
[ "$status" -eq 0 ] && exit 0
# An edit made while it ran has its own run: this result is already old.
[ "$(cat "$state/$key" 2>/dev/null)" = "$token" ] || exit 0

{
  if [ "$status" -eq 124 ]; then
    echo "Paired tests of ${file#"$root"/} did not finish in 90s; run them yourself before delivering."
  else
    echo "Paired tests of ${file#"$root"/} failed. If the change is still half done, finish it first; otherwise fix the cause, never the test."
    printf '%s\n' "$output" | sed 's/\x1b\[[0-9;]*m//g' \
      | grep -E '\(fail\)|FAIL|error:|Error:|Expected|Received|✗|×|[0-9]+ (pass|fail)' | cut -c1-200 | head -25
  fi
  printf 'Command: %s' "${runner[*]}"
  printf ' %s' "${tests[@]#"$root"/}"
  echo
} >&2
exit 2
