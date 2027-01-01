---
name: th-core-capabilities
description: >-
  Regra da Tropical Hub para capacidades que se repetem num projeto (IA e assistentes, tempo real por WebSocket, fila e jobs, e-mail, pagamento, frete, busca): cada uma nasce como pacote de base declarativo no monorepo, e o primeiro uso é só uma declaração sobre ela. Traz o teste da segunda aparição, o formato da base (interface de provedor, registro de ferramentas, canal declarado, fake obrigatório) e a lista do que a base deve dar de graça. Inclui o SDK de cliente (núcleo sem framework mais adaptadores finos para web e celular) que consome a mesma base. Use ao implementar IA, assistente, ferramenta de modelo, realtime, canal, notificação ao vivo, integração externa nova, ou ao notar que uma capacidade seria reescrita em outro lugar. Use também antes de cogitar um pacote novo no kit compartilhado: traz o critério do que não deve virar pacote.
---

# Capacidade que se repete vira pacote de base

Capacidade é algo que o sistema fará em mais de um lugar: falar com um modelo de IA, empurrar evento ao navegador, rodar trabalho em fila, enviar e-mail, cobrar, cotar frete, guardar rascunho do que a pessoa digita, pedir desbloqueio a quem resolve. A primeira entrega não escreve "a feature"; escreve a **base** em `packages/<capacidade>` e depois a feature como declaração sobre ela. Quem implementar a segunda IA, o segundo canal ao vivo ou o segundo provedor não pode precisar copiar nem reescrever a primeira.

## Teste da segunda aparição

Antes de dar a base por pronta, pergunte como seria a próxima feature da mesma capacidade. Se a resposta for "copiar o arquivo e trocar", a base falhou: o que mudou entre as duas vira declaração (dados), e o que não mudou fica na base (código). Ao entregar a primeira feature, escreva no documento da base, em poucas linhas, o que uma segunda feature precisaria declarar. Quando a segunda de fato aparecer, ela prova a base; se exigir editar a base além de declarar, volte e ajuste a base antes de seguir.

## Formato da base

1. **Pacote próprio** no monorepo (`packages/<capacidade>`), escopo do projeto, sem depender de `apps/*`. Quem consome (API, worker, web) importa o pacote; nunca o contrário.
2. **Interface de provedor** estreita e uma implementação real mais uma **fake** determinística (roteirizável nos testes). A troca de fornecedor é configuração. A fake é obrigatória e recusada em ambiente publicado.
3. **Declaração em vez de código**: a feature é um objeto com chave, esquema de entrada e saída, permissões, limites e regras; a base valida a declaração na subida e falha alto se estiver incompleta.
4. **Registro**: ferramentas, canais, templates e jobs entram num registro com nome único; o registro rejeita duplicado e exige autorização declarada, nunca implícita.
5. **Contrato compartilhado**: tipos, validadores, códigos de erro e nomes de evento ficam no pacote de contrato, usados pelos dois lados.
6. **O que a base entrega de graça** a toda feature: autorização, limite de uso, custo ou cota quando houver, idempotência, auditoria, falha amigável ao usuário (nunca erro técnico), observabilidade com chaves de log fixas, testes de abuso e de concorrência prontos para reaproveitar, e documentação de "como declarar a próxima". E-mail tem ainda o tema visual do app declarado uma vez na base (regra visual em `th-ui-screens/references/emails.md`).
7. **Serviço externo só no worker**; a requisição grava e enfileira, o resultado chega ao navegador pelo canal ao vivo, com retomada sem perda.

## O outro lado: SDK de cliente da mesma base

Toda base tem as duas pontas, e o front (web ou celular) nunca fala com a base na mão (fetch solto, socket cru, parsing de resposta em cada tela). Cada capacidade entrega, no mesmo pacote ou num irmão, um **SDK de cliente**:

1. **Núcleo sem framework** em TypeScript puro (sem React, sem DOM obrigatório), que roda igual no navegador, no celular e em teste: recebe o transporte por injeção (fetch, WebSocket, armazenamento), usa os tipos e validadores do contrato e devolve estados explícitos (carregando, pendente, pronto, falhou com código amigável).
2. **Adaptadores finos** por plataforma, só colando o núcleo ao framework: hooks para React na web, o equivalente no app móvel. Sem regra de negócio nos adaptadores.
3. **Mesmo contrato dos dois lados**: o SDK importa tipos, códigos de erro, nomes de evento e canais do pacote de contrato; mudar o servidor sem mudar o contrato quebra a compilação do cliente.
4. **Comportamento de rede resolvido uma vez**: reconexão com recuo, retomada sem perda, queda para consulta periódica, cancelamento, deduplicação, idempotência por chave do cliente, expiração de sessão, modo offline quando fizer sentido.
5. **Fake de cliente** para testes de tela e storybook, roteirizável como a fake do servidor.
6. A tela nova de uma feature declarada na base deve caber em poucas linhas: assinar o canal ou chamar a operação pelo SDK e desenhar os estados que ele devolve.

Teste da segunda aparição vale aqui também: a segunda tela (ou o primeiro app móvel) que precisar de mais que o SDK mostra o que falta nele.

## Experiência de uso própria, pensada para agente

Não se copia a experiência de outro framework nem se cria comando gerador por imitação. Quem mais escreve código com a base é um agente, então a experiência é feita para ele: funções `define*` fortemente tipadas (o compilador diz o que falta declarar), mensagens de erro de declaração que dizem o conserto, exemplos mínimos executáveis por capacidade, um arquivo de documentação para agente gerado a partir do código (resumo curto mais referência completa) e uma suíte de conformidade que toda declaração nova pode rodar. Gerador de arquivos só entra se a segunda aparição mostrar repetição que o tipo e o exemplo não resolvem.

## Loop de melhoria da base

Quem mexe numa base e acha bug, lacuna de tipo, gargalo de desempenho ou melhoria no pacote compartilhado não contorna dentro do projeto consumidor: corrige na base, no repositório dela.

1. Reproduza com um teste que falha no próprio repositório da base.
2. Corrija numa worktree do repositório da base, com os gates dele verdes (tipos, lint, formato, testes e tamanho do pacote; desempenho medido à mão quando a mudança toca caminho quente, com o número no PR, nunca como teste que falha).
3. Agrupe as correções da mesma rodada num único PR; descreva o que era, o que passou a ser e a prova, e inclua entrada de versão.
4. O projeto consumidor aponta para a versão corrigida (link local durante o trabalho, versão publicada depois) e passa a rodar a suíte dele contra ela.
5. Mudança que quebra contrato público da base exige nota de migração e ajuste de todos os consumidores conhecidos no mesmo ciclo.

Além do loop sob demanda, uma rotina periódica audita a base (testes, tamanho, desempenho, dependências, tipos frouxos, documentação de agente desatualizada), corrige o que achar e abre o PR; a rotina nunca muda contrato público sem nota de migração e nunca publica versão sozinha sem os gates verdes.

## Quando não criar pacote

Nem tudo vira pacote. São dois níveis, com exigências diferentes:

- **Pacote dentro do projeto (`packages/<capacidade>`):** quando a capacidade se repete no próprio projeto. Usada num lugar só, sem sinal de repetição, continua dentro do app, escrita já com as fronteiras da base (interface estreita, fake, declaração) para a extração ser mecânica. Extraia na segunda aparição, não na terceira.
- **Pacote compartilhado entre projetos (kit publicado):** quando as três respostas forem sim: (1) a capacidade pode servir a outro projeto nosso, existente ou do tipo que fazemos (portal de cliente, app com IA, integração com HubSpot ou ERP), mesmo que nenhum outro a use hoje; (2) o que vai para o kit é genérico, sem regra deste produto nem de cliente, e a parte específica fica no app como declaração sobre o kit; (3) nenhum serviço de plataforma ou biblioteca consolidada resolve bem. Pacote publicado custa revisão, versão, documentação, skill e medição, e o de segurança traz responsabilidade permanente: pese isso na resposta (1), sem que seja motivo para guardar no app o que outro projeto poderia usar.

Ao propor um pacote novo no kit, apresente as três respostas ao usuário antes de começar.

## Referências

- `references/ai-and-assistants.md`: provedor, registro de ferramentas, laço de uso, assistente declarativo, defesas e custo.
- `references/realtime.md`: canal declarado, autorização por tipo, replay, cliente do navegador e limites.
