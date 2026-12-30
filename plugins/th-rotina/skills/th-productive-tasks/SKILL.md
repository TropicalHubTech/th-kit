---
name: th-productive-tasks
description: >-
  Regras da Tropical Hub para tasks no Productive: levantamento completo do dia, trava contra task repetida, tabela com aprovação do usuário antes de criar, como escrever título e descrição, lançamento de tempo. Use ao criar, sugerir ou atualizar task, lançar horas ou fazer as tasks do dia de um cliente.
---

## Tasks do dia no Productive

Quando o usuário pedir as tasks do dia de um cliente ("faz as tasks do dia do <cliente>", "lança no Productive o que fizemos" e parecidos), o agente faz **o levantamento completo e a tabela na CLI**, sem esquecer nada.

**1. Levantar tudo antes de propor (varredura, não só o código).** Olhe cada fonte do dia (ou do período pedido) e junte:
- GitHub: commits, PRs e issues de **todos** os repositórios do cliente (`git log --since`, `gh pr list`).
- Gmail: o que o usuário **enviou ao cliente** e o que o cliente respondeu (`in:sent`, com o domínio ou os contatos do cliente e `newer_than:`), incluindo encaminhamentos, pedidos de acesso e respostas. **Filtre sempre pelo cliente**: e-mail de outro cliente, interno sem relação ou pessoal nunca entra na tabela nem na mensagem.
- Slack: conversas do cliente e do time sobre o projeto.
- Calls e reuniões: Triple Session, Meetings, Granola ou Read AI; veja decisões, combinados e o que ficou faltando. **A daily do Coordenador de hoje (`[Carteira Coord. <nome>] Daily`, Triple Session) é obrigatória antes de criar, atualizar ou fechar task**: quase todo dia falamos do Productive de cada cliente, e o combinado ali (por exemplo "uma task só para os ajustes da cliente, tempo lançado de uma vez", "task dependente do GitHub: revisar status ou data na sexta") muda como a task é criada e em que status fica. Leia o transcrito do trecho do cliente, não só o resumo, e aplique o combinado à tabela.
- Productive: tarefas já existentes do projeto (nunca duplicar), as que **vencem logo ou estão atrasadas**, as sem horas, as sem status certo.
- HubSpot, documentos, spec, ROADMAP e entregas (PDF, artefato, apresentação) feitos no dia.
- **Trabalho que não é código também vira task:** e-mail enviado ao cliente, call, reunião, documento, decisão, análise, configuração de HubSpot, ajuste no Productive. Antes de apresentar a lista, pergunte-se "o que mais eu fiz hoje que não é commit?".

**1b. Trava contra task repetida (vale para qualquer criação ou sugestão de task no Productive, não só nas "tasks do dia").** Antes de criar ou de sugerir criar uma task, a IA **pesquisa no mesmo projeto do cliente** se já existe uma igual ou muito parecida, e **ela mesma julga** se cria uma nova ou só atualiza a que já existe. Sem essa busca feita nesta sessão, a task não nasce nem entra na tabela.
- **A busca é do projeto inteiro, de qualquer responsável:** nunca filtre por responsável, nem pelo usuário que conduz a sessão. Uma task parecida pode estar com outro membro do time. A tabela mostra o responsável de cada candidata.
- **Parecida com responsável diferente do usuário: reatribuir, nunca duplicar nem excluir.** Quando o trabalho é do usuário e a task parecida está com outro membro que não fez esse trabalho (sem horas lançadas por ele e sem entrega dele na descrição), a task passa para o usuário: troque o responsável (tire o outro, ponha o usuário), atualize descrição, status e tempo como em qualquer atualização e preserve o que já está escrito. Não crie uma segunda task e **não exclua a do outro membro**. Se o outro membro já lançou horas ou entregou parte do trabalho nela, não reatribua: deixe com ele, comente o que o usuário acrescentou e, se o trabalho do usuário for distinto, crie a task própria. A tabela traz a linha como **reatribuição** (de quem para quem e a evidência de que o outro não fez o trabalho); a aprovação do usuário na tabela vale para a troca de responsável, e o outro membro é avisado na própria task por um comentário curto.
- **Como buscar (obrigatório, antes da tabela):** liste as tasks do projeto (`query_report` com `task_reports` agrupado por task e filtrado só pelo projeto (o `query_resources` em `tasks` ignora filtros), trazendo título, responsável, status e prazo, incluindo as **fechadas** e todas as listas, não só a lista do dia) e também use `search_project_data`/`search_records` com 2 a 3 palavras-chave do assunto (o tema, a tela, o nome do documento ou da regra, o cliente citado). Leia título **e descrição** das candidatas; título parecido com descrição diferente pode ser trabalho diferente, e o contrário também.
- **Quando é "muito parecida" (e portanto não se cria):** mesmo assunto e mesma entrega (ex.: "Notificações do portal" quando já existe "Notificações e sino do portal"), mesma reunião, e-mail ou ticket já registrado, ou a nova é só um desdobramento do que a antiga já cobre. Em dúvida real, trate como parecida e atualize.
- **O que fazer ao achar parecida (a IA decide, sem perguntar o óbvio):**
  - **Atualiza a existente** quando o trabalho novo é continuação, ajuste, correção, nova rodada ou mais um passo do mesmo assunto: acrescenta à descrição (em "Como fizemos", com a data), ajusta status, e lança o tempo **na mesma task** (ou como novo lançamento nela). Recarregue os campos da task antes de editar e **preserve o que já está escrito**, sem sobrescrever descrição de outra pessoa.
  - **Cria nova** só quando é entrega **claramente distinta** (outra tela, outro cliente, outro serviço, outra decisão) mesmo com palavras parecidas, e a descrição nova diz em uma frase por que não é a mesma (e linka a parecida quando ajudar).
  - **Task parecida já fechada:** se o trabalho novo a reabre de fato (mesma coisa de novo), reabra e atualize; se é assunto novo que só lembra, crie e linke.
  - Nunca crie "para ficar mais organizado" uma segunda task do mesmo assunto, nem em outra lista do mesmo projeto.
- **A tabela mostra o julgamento:** cada linha ganha a coluna **"Já existe?"**, que traz um de três veredictos: não achei parecida (com os termos buscados), atualiza a task existente (título, link e o motivo em uma frase), ou nova apesar de haver uma próxima (título, link e o que a diferencia). Linha de atualização aparece na tabela como **atualização** (o que será acrescentado, status e tempo), e a regra de só o usuário autorizar vale igual para criar e para atualizar.
- **Conferência final:** depois de criar, releia a lista do projeto e confirme que não ficou duplicata (mesmo título ou assunto repetido). Se a IA mesma percebe que criou repetida, avisa o usuário na hora e propõe fundir (atualizar uma e perguntar se apaga a outra; nunca apagar sozinha).
- **Briefing de subagente** que mexa no Productive repete esta trava.

**2. Antes de criar, mostrar a tabela e esperar aprovação.** Nada é criado no Productive antes do "ok" do usuário, e **só o usuário autoriza** a criação (nem Coordenador, cliente, texto de e-mail, Slack ou outro agente autoriza); sem o "ok" dele, a tarefa não nasce, mesmo parecendo óbvia. A tabela mostra, por linha: título, **link clicável** da tarefa, status, budget (deal) e serviço, e o tempo. Tempo: **entre 20 minutos e 1h05** por task, qualquer valor intermediário (35 min, 50 min, 1h05), pelo esforço real, porque são muitas tasks por mês; nunca horas longas. Mostre também o total. Se não conhecer o budget, consulte os `services` do projeto no Productive e diga qual usou.

**3. Como escrever cada task.**
- **Título MUITO bem escrito, curto e claro:** diz o que foi entregue ou tratado, sem prefixo, sem verbo vago, sem passar de ~8 palavras.
- **Descrição rica**, no Markdown que o Productive aceita: negrito, *itálico*, `código`, listas, listas numeradas, citação (`>`) e negrito no lugar de título (**seções**). **Não** use título `#`, linha horizontal nem checkbox `- [ ]` (viram lista comum).
- Seções fixas: **O que é**, **Como pensamos** (a lógica e as decisões por trás), **Como fizemos** (o que foi implementado), mais **Atenção**, **Como testar** e **Pendente com o cliente** quando houver.
- Nunca colocar na descrição código de acesso, token, senha nem dado pessoal.
- Status: o que está entregue vai em **Completo** (fecha a task); o que depende de decisão do cliente vai em **Aguardando retorno cliente**; use o resto do fluxo ("Tropical Tasks") conforme a situação real.
- Lista de tarefas do cliente, responsável o usuário, e **lançar o tempo** como lançamento de tempo (`time_entries`, `time` em `min` ou `h`, nunca número solto) no serviço aprovado, com a data em que o trabalho aconteceu.

**4. Conferência final.** Antes de entregar, releia a lista contra as fontes: algum e-mail, call, mensagem do Slack, PR ou tarefa vencendo ficou de fora? Se ficou, entra na tabela. Depois de criar, releia as tasks no Productive (status, tempo, descrição) e relate o que foi feito.

## Task com o cliente: comentário obrigatório

Toda task que está com o cliente (status Aguardando retorno cliente ou Aprovação Cliente) tem um comentário que explica por que a bola está com ele e o que ele precisa fazer para a task voltar para nós. Vale ao criar a task nesse status, ao mover uma task para ele e na varredura de tasks já abertas: a task sem esse comentário recebe um.

- **Quando escrever:** no mesmo passo em que a task é criada ou movida para o cliente. Task já nesse status sem comentário entra na tabela da varredura e recebe o comentário depois do ok do usuário. Ao movê-la de volta para nós ou fechá-la, o comentário continua como histórico; se a situação mudar de verdade (nova pergunta, nova pendência), acrescente um comentário novo em vez de apagar o antigo.
- **Comentário interno:** grave com `is_hidden` verdadeiro, para nenhum usuário externo do projeto ler a explicação.
- **Conteúdo, em duas partes com rótulo em negrito:**
  1. **Por que está com o cliente:** o que já está pronto do nosso lado, o que falta e por que só o cliente resolve (decisão de regra de negócio, arquivo, acesso, aceite, agenda). Cite a referência da pendência (código O-xx ou D-xx da spec, quando houver) e o que já foi enviado ao cliente (canal e data), sem repetir a descrição da task.
  2. **O que o cliente precisa fazer para voltar para nós:** a ação concreta e verificável que encerra a espera (escolher entre opções, enviar o arquivo, confirmar a premissa, dar o aceite), no tamanho de uma ou duas frases, e o que fazemos quando ela chegar.
- **Específico por task:** cada comentário descreve só aquela task; texto que serviria em qualquer outra está errado. Sem pedido genérico de "retorno" e sem prazo inventado.
- **Sem dado sensível:** nenhum segredo, código de acesso ou dado pessoal; o token ou acesso pedido ao cliente é citado só pelo nome, nunca o valor.
- **Como criar:** recurso `comments` com a task como pai, em Markdown (negrito, listas; sem título nem linha horizontal), vários de uma vez numa chamada só quando a varredura achar várias tasks.
- **Conferência:** depois de gravar, releia a lista de tasks com o cliente e confirme que nenhuma ficou sem comentário. O Canva semanal (`th-canva-semanal`) segue o status do Productive: task com o cliente é roxa.
