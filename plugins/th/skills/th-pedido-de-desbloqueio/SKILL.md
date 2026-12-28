---
name: th-pedido-de-desbloqueio
description: Regra da Tropical Hub para quando alguém tenta fazer algo e é travado por uma coisa que só outra pessoa resolve (cadastro que falta, permissão, aprovação, limite, configuração). A recusa diz o que falta e quem resolve, e oferece um botão para avisar essa pessoa; o aviso é uma notificação própria, de alguém travado, sem repetição (uma por bloqueio, quem chega depois só se junta à espera), e se resolve sozinho quando o bloqueio some, avisando todos que esperavam. Use ao criar ou revisar mensagem de recusa, permissão, aprovação, notificação ou qualquer fluxo em que alguém dependa de outra pessoa para continuar, em qualquer app, site ou sistema.
---

# Pedido de desbloqueio: travou, avisa quem resolve, uma vez só

Recusa que manda a pessoa procurar alguém deixa o trabalho parado e depende de ela lembrar, achar e convencer essa pessoa. Todo produto que fazemos resolve isso dentro dele: a tela diz quem resolve e avisa essa pessoa com um clique, sem que cinco pessoas travadas no mesmo ponto virem cinco avisos.

## Quando vale

- **Vale:** a ação foi recusada por algo que a própria pessoa não pode resolver e outra pode. Exemplos: cadastro que falta e é de outro papel (custo, contrato, preço, tabela), permissão que ela não tem, aprovação pendente, limite atingido, configuração do sistema, registro arquivado ou travado por outra pessoa.
- **Não vale:**
  - erro que a própria pessoa corrige (campo inválido, dado que falta no formulário dela);
  - falha de rede ou do servidor, que se resolve tentando de novo;
  - o que ela pode resolver sozinha. Nesse caso a recusa leva direto ao lugar de resolver, com o contexto já preenchido, sem pedido.
- **A mesma recusa muda conforme quem lê.** Quem tem permissão para resolver vê o caminho para resolver; quem não tem vê o pedido. As duas vêm da mesma checagem de permissão que a tela já usa.

## A recusa

- **Diz o que falta, de quem e quem resolve,** com os nomes da tela.
  - Quem resolve é o papel ou as pessoas que têm a permissão certa; nunca um "administrador" genérico quando o sistema sabe quem é.
  - Permissão ou escopo de um serviço conectado vai pelo nome técnico exato (`th-permissao-que-falta`).
  - Nunca revela dado restrito: falta o salário, sem o valor; falta o contrato, sem os números.
- **Traz o botão de avisar ao lado do texto,** no lugar onde a recusa aparece (campo, aviso, tela vazia), e não em outra tela. A pessoa pode acrescentar uma nota curta, opcional.
- **O que ela estava fazendo não se perde:** o formulário fica preenchido e o rascunho fica guardado. Quando o bloqueio sumir, ela termina dali.

## Um bloqueio, um pedido

- **Chave do pedido:** o tipo de bloqueio mais o que está bloqueado, no nível em que se resolve. Por exemplo, o salário de uma pessoa num mês, o contrato de um projeto, uma permissão num registro.
  - Duas pessoas travadas pela mesma chave estão no mesmo pedido.
  - Uma pessoa travada por duas chaves faz dois pedidos.
- **Quem chega depois não avisa de novo:**
  - no lugar do botão, a tela diz que quem resolve já foi avisado, quando e por quantas pessoas;
  - oferece entrar na espera, para ser avisado quando resolver;
  - entrar na espera não gera notificação nova.
- **A mesma pessoa não reenvia em seguida.** Lembrar de novo só fica disponível depois de um intervalo (um dia, por exemplo), uma vez por intervalo. O lembrete atualiza a notificação que já existe, em vez de criar outra.
- **A garantia é no servidor:** uma linha por chave aberta, com unicidade no banco e envio idempotente. Dois cliques ao mesmo tempo, em duas abas ou em duas pessoas, dão um pedido só. Esconder o botão na tela não basta.

## A notificação de quem resolve

- **Vai a todas as pessoas com a permissão que resolve,** dentro do escopo delas (o gestor daquele cliente, não todos os gestores). Nunca vai a quem não pode resolver. Nunca vai só ao dono da conta.
- **É de um tipo próprio, diferente das outras:**
  - mostra que alguém está parado esperando;
  - fica no alto até ser resolvida;
  - diz quantas pessoas esperam e desde quando;
  - não some ao ser lida, porque ler não resolve.
- **Leva direto ao lugar de resolver,** com o contexto preenchido (a pessoa, o mês, o projeto), para quem resolve não precisar procurar.
- **Também chega fora da tela,** pelo canal que o produto já tem (e-mail, push, Slack), sem dado restrito e respeitando a preferência da pessoa.

## Resolve sozinho

- **O pedido se fecha quando o bloqueio some,** pelo próprio evento da mudança, conferindo de novo a condição. Por exemplo, o salário cadastrado cobre o dia, o contrato foi criado, a permissão foi dada. Nunca depende de alguém clicar em "resolvido".
- **Todos que esperavam são avisados** de que já podem continuar, com o link de volta ao que estavam fazendo.
- **Quem resolve pode recusar o pedido,** com um motivo curto. Quem esperava recebe o motivo e a recusa não volta a pedir na mesma chave até mudar algo.
- **Sem dono por muito tempo,** o pedido sobe para o próximo papel que resolve, se houver. A recusa nunca fica sem destino.

## Tempo real e dados

- O estado do pedido (aberto, quantos esperam, resolvido) é ao vivo para quem está com a recusa na tela e para quem resolve.
- O pedido guarda: quem pediu, quem espera, a chave, quando, a nota e a resolução. Não guarda valor restrito.
- Log e telemetria contam pedidos por tipo, sem nome nem nota. Um bloqueio que se repete é sinal de configuração faltando ou de permissão mal distribuída, e serve para corrigir na origem.

## Base, não tela por tela

É capacidade que se repete. Ela nasce como base (`th-capacidades-base`): o tipo de bloqueio é uma declaração com a chave, a permissão que resolve, onde resolver, a condição que confere se ainda está bloqueado e o evento que dispara a conferência. A recusa nova ganha o pedido só por declarar isso. Assistente ou outro programa que encontra o mesmo bloqueio usa o mesmo pedido.

## Prova

Teste de regra:
- duas pessoas e dois cliques simultâneos na mesma chave geram um pedido e uma notificação;
- o lembrete respeita o intervalo;
- a notificação só chega a quem tem a permissão, dentro do escopo;
- o pedido se fecha sozinho quando a condição some, e avisa quem esperava;
- quem não pode ver o registro recebe a mesma resposta de um registro que não existe.

## Revisão

- Recusa por algo que só outra pessoa resolve, sem dizer quem nem oferecer o aviso: **should-fix**.
- Aviso que se repete por pessoa ou por clique: **must-fix**.
- Notificação que vai a quem não pode resolver, ou que leva dado restrito: **must-fix**.
