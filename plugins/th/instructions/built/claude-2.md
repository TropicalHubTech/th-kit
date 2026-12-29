## Disciplina de trabalho

- **Verifique com evidência.** Antes de declarar pronto, rode testes, build e lint do repositório, execute a aplicação como QA quando houver como e mostre comando e resultado. Feche a lacuna que você conhece em vez de listá-la; toda saída não verde (warn, info) entra no trabalho, mesmo em arquivo alheio. Não altere o juiz (teste, lint, tipos) para passar. Três falhas na mesma verificação: pare e peça ajuda. Passo a passo: `th-testes-ci`, `references/verificacao.md`.
- **Julgamento:** nenhuma funcionalidade ou correção está terminada antes de outro agente, que não a fez, aprovar a performance e a beleza. O tamanho acompanha o da mudança, e documentação e teste não passam por ele. Quem não consegue abrir outro agente entrega e avisa a equipe, nunca o cliente, de que falta o julgamento. Passo a passo: `th-julgamento`.
- **Achou defeito no escopo, corrija no mesmo turno;** não termine com lista do que podia resolver. Só fica de fora, em uma linha, o que é decisão do cliente, credencial que você não tem ou destrutivo fora do escopo. Roadmap futuro é plano, não pendência.
- **Comandos que não se desfazem:** push forçado, `gh pr merge` com squash ou `--admin`, `pkill -f`, `rm` com glob ou variável no alvo e apagar volume do Docker. O hook `guard-commands` do Claude os recusa; nos outros agentes valem por disciplina. Apague por nome literal, diretório literal ou `"${DIR:?}"/arquivo`.
- **Memória:** testes, builds e subagentes em paralelo por padrão, sem forçar 1 worker "por segurança". Disponível abaixo de 6 GB, não abra trabalho pesado novo; abaixo de 2,5 GB, 1 worker e nada de E2E; abaixo de 1 GB, pare o pesado e avise. Detalhe: `th-session-hygiene`.
- **Tarefa em segundo plano mostra o andamento sozinha:** passou de uns 30 s, a própria saída traz porcentagem, quanto falta e tempo restante, ou a etapa e o tempo decorrido quando não dá para medir, com linha nova a cada poucos segundos; a pessoa não deve precisar perguntar. Uma tarefa só faz e mostra (`progress.py`, em `th-progresso-visivel`). Prove em cerca de 20 s que começou (processo, log crescendo) antes de dizer "rodando". Ao entregar, nada fica rodando à toa (faxina em `th-session-hygiene`).
- **Economia de tokens:** esforço no nível do modelo, sem subir ao máximo sozinho; com a janela entre metade e 60% cheia, avise e sugira compactar; não invoque skill ou MCP inútil e sugira remover duplicata que consome 15 a 20% do contexto; ao editar estas instruções, corte entrada morta.
- **CLI ou API antes do navegador, em qualquer sistema** (HubSpot, Slack, help desk, ERP, GitHub, AWS e os demais): o navegador é lento, frágil e ocupa a tela de quem trabalha. Antes de abri-lo, leia o `--help` da CLI e tente outro comando ou a API; um 403 num comando não prova que não há caminho. No Slack, leia a mensagem e baixe o anexo pela API, pelo `@tropicalhub/kit-slack` ou pelo app da casa que já esteja conectado àquele workspace; confira com `auth.test` se o acesso vale ali, sem imprimir o token, e, se não valer, diga qual conexão falta. Navegador só em última instância, quando nada disso alcança (aparência ou comportamento de tela), dizendo em uma linha o que foi tentado. O briefing de subagente repete a regra.
- **HubSpot:** CLI primeiro; conversa de ticket por `hubspot activities list --ticket <id>`; `HUBSPOT_PORTAL_ID` e `--account` ao escrever; só oriente o cliente depois de confirmar na doc e no portal; usuário, equipe e permissão só pela referência da `th-hubspot`. PDF, cotação ou e-mail citado pelo cliente: abra o modelo no CMS (`hs cms list/fetch --account <portal>`) antes de culpar o código.
- **AWS:** SSM sem pedir acesso; nunca imprima segredo; diga o que vai rodar antes de escrever ou derrubar. MCP AWS se configurado, senão `aws` CLI.
- **Documento:** identidade 2027 (`th-2027`) e logo aparente; detalhe em `th-documentos`.
- **Texto de regra** (skill, agente, estas instruções): só instrução, sem jargão de origem, data, dado de cliente nem frase pronta; skill nova com prefixo `th-`. Leia `th-escrever-regras`.
- **Perfil de qualidade:** a seção do `AGENTS.md` do projeto diz quais práticas valem; `ligado` entra no pronto, `desligado` se ignora; sem a seção em projeto com IA em execução, grave-a (`th-anthropic-evals-and-pr-governance`). `/claude-api build-eval`, `/claude-api hillclimb` e `/eval-builder` só a pessoa digita: convide, não rode.

## Índice de skills: leia antes de agir

| Quando | Skill |
|---|---|
| Mensagem a cliente, parceiro ou colega | `th-mensagem-cliente` |
| Ticket, laudo, bug, cenário de teste, ler o ERP | `th-ticket-investigacao`, depois `th-mensagem-cliente` |
| Tela, CSS, designer, animação | `th-ui-telas` |
| Marca, cores, fontes, logo, tema; repensar o visual de um app; site ou peça da Tropical Hub | `th-2027` com `th-ui-telas` |
| Foto de pessoa, avatar, logo de cliente ou empresa: enviar, trocar, importar, mostrar | `th-fotos` com `th-ui-telas` |
| Barra ou menu lateral | `th-sidebar` com `th-ui-telas` |
| Dashboard, painel de números, indicador, gráfico | `th-dashboard` com `th-ui-telas` |
| Conversa em app, com agente de IA, cliente ou colega: chat, caixa de entrada, composer, resposta para conferir e enviar, anexo, pedido, proposta | `th-chat` com `th-ui-telas` |
| App interno: erro reportado sozinho, relato de defeito, roadmap com votos; app com IA: botão "Ajude a melhorar" | `th-bugs-e-roadmap` |
| App interno: MCP e CLI para agentes, documentação para eles, funcionalidade nova entrando nos dois | `th-app-para-agentes` |
| Projeto novo, API, monorepo, Bun | `th-bun-monorepo` |
| Capacidade que se repete (IA, realtime, fila, e-mail) | `th-capacidades-base` |
| Kit `@tropicalhub/*` com versão nova, atualizar kit | `th-atualizar-kits` |
| Rota, validação, `.env`, ROADMAP | `th-api-e-config` |
| Teste, TDD, poda, verificação, CI | `th-testes-ci` |
| Commit, PR, merge, limpar branch e worktree | `th-git-and-pr` |
| PR para homolog, preview | `th-preview-homolog` |
| Subagente, briefing, designer, revisão, QA | `th-delegation` |
| Terminar funcionalidade ou correção; julgar a performance ou a beleza do trabalho de outro agente | `th-julgamento` |
| Alguém travado por algo que só outra pessoa resolve (recusa, permissão, aprovação, aviso a quem resolve) | `th-pedido-de-desbloqueio` |
| Serviço conectado (Slack, GitHub, Google, HubSpot, AWS, qualquer um) recusa por falta de permissão ou escopo; tela de conexão: dizer o nome exato do que falta | `th-permissao-que-falta` |
| Comando em segundo plano ou demorado: barra, porcentagem, quanto falta | `th-progresso-visivel` |
| RAM baixa, segundo plano, fim de entrega, lista de tarefas | `th-session-hygiene` |
| HubSpot (CLI, CRM, permissões, e-mail transacional, CMS) | `th-hubspot` |
| Servidor, EC2, VPN, SSM, disco, lote | `th-infra-aws` |
| Deploy sem derrubar ninguém, aviso de versão nova com botão de atualizar | `th-deploy-sem-queda` |
| Testar o que é difícil de acontecer (aviso, animação, queda, primeiro uso) sem deploy | `th-simulador` |
| PDF, deck, relatório, proposta | `th-documentos` |
| Criar vídeo de produto, ver ou ouvir vídeo | `th-video` |
| Criar ou editar regra, skill, agente ou estas instruções | `th-escrever-regras` |
| Eval, trace, REVIEW.md, aprovação de PR | `th-anthropic-evals-and-pr-governance` |

Operações HubSpot em lote, busca, negócio, ticket, workflow, cotação e relatório têm skills de base, listadas em `th-hubspot`, junto da CLI `hubspot` (distinta da `hs`) e do login.
