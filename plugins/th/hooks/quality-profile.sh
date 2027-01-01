#!/usr/bin/env bash
# SessionStart hook: a repository that calls AI models and has not declared which
# quality practices apply to it gets one reminder. Declared or without AI: silent.
root="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
# Projects that declared it before the skills were in English keep the Portuguese heading.
heading='^#+ +(Quality profile|Perfil de qualidade)'
for doc in AGENTS.md CLAUDE.md; do
  [ -f "$root/$doc" ] && grep -qE "$heading" "$root/$doc" && exit 0
done
signal='"(@anthropic-ai/[^"]+|openai|ai|@ai-sdk/[^"]+|@openai/[^"]+|@google/genai|@langchain/[^"]+|langchain|@tropicalhub/kit-ai)" *:|^(anthropic|openai|langchain|google-genai)\b|gem ["'"'"'](anthropic|ruby_llm|ruby-openai|openai)'
git -C "$root" grep -qE "$signal" -- 'package.json' '**/package.json' 'requirements*.txt' '**/requirements*.txt' 'Gemfile' '**/Gemfile' 2>/dev/null || exit 0
echo "This repository uses an AI model and has no \"Quality profile\" section in AGENTS.md yet. Before touching an agent, prompt, model, review or approval, read section 1 of the th-anthropic-evals-and-pr-governance skill, decide by its criteria what applies here and write the section. If the task does not touch any of that, ignore this notice."
