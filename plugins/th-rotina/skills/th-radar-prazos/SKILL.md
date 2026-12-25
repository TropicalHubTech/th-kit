---
name: th-radar-prazos
description: Radar de prazos da Tropical Hub. Recebe o nome de um cliente ou ALL e levanta no Productive as tasks do usuário que vencem nesta semana e na próxima, cruzando com Gmail, calls e Slack, para dizer o que dá para mudar de status, o que dá para fazer, o que está com o cliente e o que precisa de e-mail (e se já foi enviado). Use quando o usuário pedir o radar, o resumo de prazos ou "o que vence" de um cliente.
---

# Radar de prazos

Uso: `/th-radar-prazos <cliente>` ou `/th-radar-prazos ALL`. O argumento é o cliente; sem argumento, pergunte uma vez qual. Só leitura: **nada é alterado** no Productive, no Gmail nem no Slack. Mudança de status, e-mail e mensagem só saem depois do "ok" do usuário (regra de `th-productive-tasks` e `th-mensagem-cliente`).

## 1. Janela e escopo
- `date` primeiro. Janela = segunda da semana atual até o domingo da semana seguinte (inclui o que já venceu na segunda). Horários sempre em Brasília.
- Tasks com `assignee` = o usuário e `due_date` na janela. Mostre quantas vieram, quantas já estão Completo (fora da tabela) e quantas abertas.
- **Mapa local:** ids de pessoa, projeto e status, domínios de e-mail e Coordenador de cada cliente ficam em `~/.config/tropical-hub/clientes.md`, fora do repositório, porque este pacote é público. Leia esse arquivo primeiro. Se ele não existir ou faltar um cliente, descubra os ids com `query_resources` (`projects`, `workflow_statuses`, `people`) e os domínios pelo Gmail, use-os e ofereça gravar no arquivo; nunca os escreva nesta skill.
- `ALL` = todos os projetos onde o usuário tem task na janela; agrupe a saída por cliente.
- Status, pelo nome: Completo (fechado), Em andamento, Revisão Interna, Backlog, Aguardando retorno cliente, Aprovação Cliente. Filtros que funcionam: `assignee`, `due_date`, `project`, `workflow_status` (`not_eq` Completo). Campo `status` é só filtro, nunca é lido.

## 2. Levantar (em paralelo quando ALL: um subagente `scout` ou `executor` por cliente, briefing com esta skill)
1. **Productive:** lista da janela com título, prazo, status, lista e projeto; depois a descrição das abertas (as de ticket trazem o número do ticket HubSpot e a issue). Descrição pode ser longa: carregue só das que precisar.
2. **Gmail:** o que o usuário **enviou** ao cliente (`in:sent` com os domínios e `newer_than:21d`) e o que o cliente respondeu. Para cada pendência com o cliente, ache o e-mail que a pediu, **abra a conversa** (`get_thread`) para ver a data e se há resposta; thread de uma mensagem só = sem resposta nesse e-mail (pode ter vindo por outro canal). Procure também e-mails de terceiros dirigidos ao usuário que ainda esperam resposta.
3. **Calls e reuniões (a daily do Coordenador vem primeiro):** todo dia há uma daily com cada Coordenador, e quase sempre falamos das tasks do Productive de cada cliente da carteira dele. Ela é a fonte mais recente de status e de combinados, então **leia a daily de hoje (e a de ontem, se a de hoje não existir) antes de classificar qualquer task**.
   - Ache com `list_calls` do Triple Session (`date_from` = `date_to` = hoje); o título é `[Carteira Coord. <nome>] Daily`. Uma carteira por Coordenador: leia a daily do Coordenador do cliente pedido; em `ALL`, leia todas as do dia. Sem acesso ao Meetings (falta permissão), o Triple Session basta.
   - O `get_call` traz resumo, action items, decisões e itens abertos; **o transcrito é a fonte**: leia as páginas do `get_call_transcript` até achar o trecho do cliente (o começo é conversa solta; o resumo erra nome e confunde cliente). Cite o que foi dito sobre cada task (quem prometeu o quê e para quando).
   - Cada combinado vira linha na tabela: mudança de status, prazo remarcado, task a criar ou unificar (por exemplo "uma task só para os ajustes da cliente"), pendência com o cliente, registro de horas. Combinado da daily **vence** a suposição pelo estado do Productive, mas não autoriza alterar nada sozinho: segue o "ok" do usuário.
   - Depois da daily, procure também as outras calls do cliente nos últimos 14 dias (`search_calls`): decisões e combinados que mudam status ou prazo de uma task.
4. **Slack:** conversas recentes do cliente e do time sobre cada pendência (o pedido pode ter ido por lá e não por e-mail).
5. **Repositórios e CRM** só quando o status depende disso (PR aberto, correção na homologação, propriedade no HubSpot): use `gh`/`hubspot` em leitura.

## 3. Classificar cada task aberta (uma categoria só)
- **Mudar de status agora:** o fato já está em outra fonte (cliente respondeu, pergunta enviada e aguardando, reunião aconteceu, correção na homologação). Diga de qual status para qual e a evidência.
- **Fazer agora:** a bola está conosco; ordene por prazo.
- **Com o cliente:** aguardando resposta; diga o que foi pedido, quando (data do e-mail em Brasília) e se já respondeu.
- **Precisa de e-mail:** a task depende de pedir algo ao cliente e **não achei** o pedido enviado. Cite o que buscou e não achou. Se foi enviado, mova para "Com o cliente".
- **Ritual recorrente** (alinhamentos, dailies, plannings, review): agrupe numa linha única, indicando que só vira Completo depois que acontecer.
- **Verificar:** quando as fontes não bastam (e-mail não aberto). Nunca preencher com palpite.

## 4. Saída (CLI, tabelas em Markdown, nada de arquivo nem editor)
1. Cabeçalho: cliente, janela (datas) e contagem (total, Completo, abertas).
2. **Combinado na daily de hoje:** o que o Coordenador disse e pediu sobre o cliente, uma linha por combinado, com a ação decorrente (cobre o que a tabela de status não cobre: criar ou unificar task, registrar horas, remarcar prazo).
3. **Mudar de status:** `task (link) | hoje | sugestão | evidência`.
4. **Com o cliente:** `task | o que pedimos | quando | respondeu?`.
5. **E-mail: já enviei / falta enviar:** duas listas, com assunto e data dos enviados; o que falta diz para quem e o quê. Se o usuário pedir, a mensagem vai pelo `th-mensagem-cliente`.
6. **Fazer agora, por prazo.**
7. **Limites:** o que não consegui conferir e por quê (fonte fora do ar, e-mail não aberto). Sem lista de defeitos que eu mesmo poderia ter resolvido: tente fechar a lacuna antes de entregar.
- Link de task: `https://app.productive.io/<organização>/tasks/<id>` (o formato com `/projects/<id>/` não abre).
- Sem nome interno de campo, sem travessão, sem pressa vendida: é conversa com o usuário, mas o que sair daqui para o cliente segue `th-mensagem-cliente`.
- Fecho: ofereça aplicar as mudanças de status e preparar as mensagens pendentes; só execute depois do "ok".
