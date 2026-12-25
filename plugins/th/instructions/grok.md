# Anexo Grok

Estas regras complementam o núcleo. Caminhos confirmados na documentação do Grok Build (skills, regras, agentes, MCP). Não chame ferramentas exclusivas do Claude Code (`ToolSearch`, `TaskStop`, `ListAgents`, `SendMessage`, `Workflow`, `mcp__*`).

## Onde as coisas ficam

- Regras globais: `~/.grok/rules/*.md`. Este arquivo é `~/.grok/rules/AGENTS.md`. O Grok **não** usa `~/.grok/AGENTS.md` como instrução global; regras de casa ficam em `$GROK_HOME/rules/` (padrão `~/.grok/rules/`). No projeto, ele também lê `AGENTS.md` e `CLAUDE.md` da pasta de trabalho.
- Projeto com as skills gravadas: skills em `.claude/skills` e `.agents/skills`, agentes em `.claude/agents`, regras em `.claude/rules` e este anexo em `.grok/rules/th-grok.md`. O Grok só lê isso em pasta confiada (`grok --trust`).
- Regras por caminho, as mesmas do Claude e do Codex: os outros `*.md` em `~/.grok/rules` (por exemplo `interface.md`). `AGENTS.md` desta pasta é o anexo global, não uma regra por caminho.
- Skills (prioridade no home: `~/.grok` acima de `~/.agents`, `~/.claude` e `~/.cursor`): `~/.grok/skills/<nome>/SKILL.md`. O instalador também espelha em `~/.agents/skills` para os outros runtimes. Confirme com `grok inspect` (seção Skills).
- Agentes de usuário: `~/.grok/agents/<nome>.md`, invocados com `spawn_subagent` / `--agent`. O instalador liga os agentes do plugin `th` lá. Tipo desconhecido falha com a lista válida: use só os nomes instalados (`designer`, `executor`, `scout`, `revisor-risco`, `refuter`, `qa-explorador`) ou os built-in que a sessão listar.
- MCP: `~/.grok/config.toml`, seções `[mcp_servers.<nome>]`. Não sobrescreva o `config.toml`; mescle à mão ou use `grok mcp`.
- Hooks: arquivos JSON em `~/.grok/hooks/`. O vigia de RAM deste pacote é script bash pensado para o `settings.json` do Claude (`/proc/meminfo` + `jq`). No Grok, não é registrado automaticamente. No Linux, você pode apontar um hook `UserPromptSubmit` para o mesmo script se quiser o aviso; no macOS o script sai em silêncio. Sem hook, aplique os níveis do núcleo à mão (`free -m` ou `vm_stat`).

## Como trabalhar neste ambiente

- **Kits:** o aviso de versão nova é um hook do Claude e não existe aqui. Em projeto que usa `@tropicalhub/*`, confira uma vez por sessão com `bun outdated --filter '*' '@tropicalhub/*'` e, havendo versão nova, diga à pessoa em uma linha; só atualize com o ok dela, pela skill `th-atualizar-kits`.
- **Sessão principal livre.** Trabalho que passe de uma ou duas chamadas vai para subagente (`spawn_subagent`) com o tipo certo: `executor` (código), `scout` (leitura), `designer` (visual), `revisor-risco` (risco), `refuter` (revisão de rotina), `qa-explorador` (fluxo grande). Diga em uma linha o que delegou. Frentes independentes saem juntas, cada uma com seus arquivos. RAM do núcleo prevalece. Subagentes desligados (`--no-subagents` ou config): faça na sessão.
- **Esforço sugerido:** design no modelo mais capaz disponível com esforço alto; o resto com esforço alto, sem subir ao máximo sozinho. O frontmatter `model`/`effort` dos agentes é sugestão: se o slug não existir, use a família equivalente.
- **Briefing ao `designer`:** objetivo nas palavras de quem pediu, arquivos só de UI, comportamento, o que a tela mostra, restrições, o que a lógica entrega em cada estado. Ele decide a estrutura. Ao voltar, confira `caso | capturado | veredito` e abra 2 ou 3 capturas. Ajuste volta para o mesmo agente, não refeito por você.
- **Refutador:** liste cada achado (blocker, must-fix, should-fix, nice). Resultado no PR, não em `docs/refutador.md`.
- **QA** de portal ou fluxo grande antes de avisar o cliente.

## Faxina de fim de vez

Antes do resumo: processos que você subiu saem pelo **PID** (`ps`, `jobs`, portas). Nunca `pkill -f`. Servidor de dev em uso fica. Diga o que parou. Subagente que já devolveu o resultado não precisa continuar.

## Ferramentas opcionais

- **Hugeicons:** MCP `hugeicons` em `config.toml` (`url = "https://mcp.hugeicons.com/mcp"`). Sem MCP, busque em `@hugeicons/core-free-icons`.
- **AWS:** MCP `aws-mcp` (stdio via `uvx mcp-proxy-for-aws`) se configurado; senão `aws` CLI. Detalhe em `th-infra-aws`.
- **Navegador:** use as ferramentas de browser da sessão se existirem; senão Playwright ou diga o que não viu.
- **Script longo:** primeiro plano ou log que cresce. Sem painel de terminal do Claude.
