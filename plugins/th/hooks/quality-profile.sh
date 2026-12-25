#!/usr/bin/env bash
# SessionStart hook: a repository that calls AI models and has not declared which
# quality practices apply to it gets one reminder. Declared or without AI: silent.
root="$(git rev-parse --show-toplevel 2>/dev/null)" || exit 0
heading='^#+ +Perfil de qualidade'
for doc in AGENTS.md CLAUDE.md; do
  [ -f "$root/$doc" ] && grep -qE "$heading" "$root/$doc" && exit 0
done
signal='"(@anthropic-ai/[^"]+|openai|ai|@ai-sdk/[^"]+|@openai/[^"]+|@google/genai|@langchain/[^"]+|langchain|@tropicalhub/kit-ai)" *:|^(anthropic|openai|langchain|google-genai)\b|gem ["'"'"'](anthropic|ruby_llm|ruby-openai|openai)'
git -C "$root" grep -qE "$signal" -- 'package.json' '**/package.json' 'requirements*.txt' '**/requirements*.txt' 'Gemfile' '**/Gemfile' 2>/dev/null || exit 0
echo "Este repositório usa modelo de IA e ainda não tem a seção \"Perfil de qualidade\" no AGENTS.md. Antes de mexer em agente, prompt, modelo, review ou aprovação, leia a seção 1 da skill th-anthropic-evals-and-pr-governance, decida pelo critério dela o que vale aqui e grave a seção. Se a tarefa não tocar nisso, ignore este aviso."
