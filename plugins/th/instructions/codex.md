# Anexo Codex

Estas regras complementam o núcleo. Use só ferramentas que o Codex realmente tem. Não chame `ToolSearch`, `TaskStop`, `ListAgents`, `SendMessage`, `Workflow` nem nomes `mcp__*` do Claude Code: eles não existem aqui.

## Onde as coisas ficam

- Instruções globais: `~/.codex/AGENTS.md` (este arquivo). O Codex lê `AGENTS.md` em `$CODEX_HOME` (padrão `~/.codex`).
- Skills (os dois destinos, mesmo conteúdo): `~/.codex/skills/<nome>/SKILL.md` (`$CODEX_HOME/skills`) e `~/.agents/skills/<nome>/SKILL.md` (skills compartilhadas entre runtimes). Confirme com a lista de skills da sessão; se um nome não aparecer, leia o `SKILL.md` pelo caminho.
- Projeto com as skills gravadas: elas estão em `.agents/skills/`, este texto em `.agents/th/codex.md` e a regra de interface em `.claude/rules/th-interface.md`. Se a mesma skill também aparecer no home, use a do projeto.
- Regra de interface fora desses projetos: `rules/interface.md` do plugin `th`, ligada em `~/.codex/rules/`. Leia antes de editar `.tsx`, `.jsx`, `.scss` ou `.css`.
- Agentes de persona do Claude (`designer`, `executor`, etc.) **não** são instalados no Codex. Quando a regra pedir `designer` ou `refuter`, faça você o papel (visual com a skill `th-ui-telas`; revisão listando gravidade, achado e correção) ou delegue a um subagente do Codex se a sessão tiver essa ferramenta. Não invente um tipo de agente que o Codex não listou.
- MCP: `~/.codex/config.toml`, seções `[mcp_servers.<nome>]`. Não sobrescreva o `config.toml` existente; mescle à mão.

## Como trabalhar neste ambiente

- **Kits:** o aviso de versão nova é um hook do Claude e não existe aqui. Em projeto que usa `@tropicalhub/*`, confira uma vez por sessão com `bun outdated --filter '*' '@tropicalhub/*'` e, havendo versão nova, diga à pessoa em uma linha; só atualize com o ok dela, pela skill `th-atualizar-kits`.
- **Sessão principal livre** quando houver subagentes. Trabalho longo (implementar, investigar, testar, olhar a tela) vai para subagente se a ferramenta existir; senão, faça na sessão e mantenha o relato curto. Frentes independentes em paralelo só se o ambiente permitir sem misturar arquivos. RAM do núcleo prevalece.
- **Briefing**, quando delegar: objetivo nas palavras de quem pediu, arquivos permitidos, o que a lógica entrega em cada estado, restrições (`data-testid`, textos de teste), nomes em inglês. Quem faz o visual decide a estrutura; você não dita componentes quando isso for design. Ao voltar, confira a matriz `caso | capturado | veredito` e abra 2 ou 3 capturas dos casos mais arriscados.
- **Revisão:** liste cada achado (blocker, must-fix, should-fix, nice), o que era e como foi corrigido. Não resuma em "zero must-fix". Resultado no PR, não em arquivo `docs/refutador.md`.
- **QA de portal ou fluxo grande:** percorra os perfis no ambiente de teste antes de avisar o cliente (método em `qa-explorador.md`, em `.claude/agents/` do projeto ou no plugin `th`, usado como roteiro, não como agente instalado).

## Faxina de fim de vez

Antes do resumo: liste processos que você subiu (`ps`, `jobs`, portas com `ss` ou `lsof`) e encerre pelo **PID**. Nunca `pkill -f`. Servidor de dev que a pessoa está usando fica. Diga em uma linha o que parou e o que ficou.

## Memória e esforço

Não suba o esforço do modelo para o máximo por conta própria. Ao editar instruções, corte entrada morta. Compacte a conversa quando a janela passar de ~50–60%, se o ambiente tiver esse comando.

## Ferramentas opcionais

- **Hugeicons:** MCP `hugeicons` se estiver no `config.toml`. Sem MCP, busque o nome em `@hugeicons/core-free-icons`. Nunca invente.
- **AWS:** MCP `aws-mcp` se configurado; senão `aws` CLI com `--region`. Detalhe em `th-infra-aws`.
- **Navegador:** use o que o Codex expõe (plugin de browser, se estiver ligado) ou Playwright. Sem isso, diga o que não conferiu na tela.
- **Andamento de script longo:** rode em primeiro plano ou acompanhe o log que cresce. Não use `nohup` mudo. Não existe painel `mcp__terminal`.
