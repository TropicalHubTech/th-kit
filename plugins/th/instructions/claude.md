# Anexo Claude Code

Complementa o núcleo com ferramentas do Claude Code. Ferramenta diferida: carregue com `ToolSearch` antes de usá-la.

As skills e os agentes vêm gravados no projeto (`.claude/skills`, `.claude/agents`) ou do plugin `th`, e aí aparecem com o prefixo dele (`th:th-ui-screens`, `th:designer`). Onde o texto cita só o nome, é a mesma coisa.

## Hooks (vêm com as skills; em thread de projeto na nuvem não rodam)

- `guard-commands.sh` (Bash): recusa os comandos irreversíveis do núcleo. Prosa o modelo pode furar; o hook não.
- `ram-watch.sh` (prompt, Bash, Agent, Workflow, Task): avisa a memória, calado acima de 6 GB. Precisa de `jq` e `/proc/meminfo`; sem eles, meça à mão (`free -m`, `vm_stat`) pelos níveis de `th-session-hygiene`.
- `test-on-edit.sh` (Edit e Write da sessão principal): roda em segundo plano só os testes do arquivo editado e só fala se falharem; subagente roda os seus gates. Não substitui a verificação final; suíte completa a cada edição custa mais do que protege. `TH_TEST_ON_EDIT=0` desliga.
- `interface-rule.sh` (Edit e Write, só no plugin; no projeto é a regra `.claude/rules/th-interface.md`): no primeiro arquivo de tela da sessão, traz o resumo das regras de interface.
- `quality-profile.sh` (início de sessão): lembra de gravar o `Perfil de qualidade` em repositório com IA que ainda não o tem. Codex e Grok seguem a regra do núcleo, sem o aviso.
- `kit-updates.sh` (início de sessão): uma vez por dia, avisa quais kits `@tropicalhub/*` do projeto têm versão nova. `TH_KIT_UPDATES=0` desliga.
- `skill-updates.sh` (início de sessão): uma vez por dia, avisa que as skills gravadas no projeto têm versão nova, para você atualizá-las sozinho no começo da entrega. Na nuvem, vale a mesma regra, escrita no `AGENTS.md`. `TH_SKILL_UPDATES=0` desliga.

## Subagentes e esforço

Opus só em design, `scout` em Haiku com esforço `low` e o resto em Sonnet; Opus e Sonnet em `high`, fixado no `effort` do frontmatter do agente e no `modelSettings` do `settings.json`. Nome de modelo é sugestão: sem o slug, use a família equivalente com o mesmo esforço. Agente sem `effort` próprio (`general-purpose`, `Explore`, `Plan`) recebe `effort` na chamada; sem modelo próprio, cai em Sonnet por `CLAUDE_CODE_SUBAGENT_MODEL` no `env` do `settings.json`. Delegação e briefing: `th-delegation`.

## Ferramentas opcionais

- **Chrome:** última instância, só para o que nem CLI nem API alcançam; sem extensão, Playwright, dizendo o que não viu. No Linux, extensão desconectada com o Claude Desktop instalado: o manifesto dele em `~/.config/google-chrome/NativeMessagingHosts/` (`com.anthropic.claude_browser_extension.json`) toma o lugar do do Claude Code; renomeie, reinicie o Chrome e devolva o nome.
- **MCP:** Hugeicons (`https://mcp.hugeicons.com/mcp`) e AWS (`uvx mcp-proxy-for-aws@latest`) são opcionais e ficam na configuração de cada pessoa; o plugin não os instala.
