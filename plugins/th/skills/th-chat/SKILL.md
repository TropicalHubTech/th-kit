---
name: th-chat
description: Como desenhar e construir um chat dentro de um app, no centro a conversa entre uma pessoa e um agente de IA. Use ao criar, redesenhar, polir, auditar ou revisar chat, chat com IA, chat com agente, assistente, copiloto, tela de conversa, painel lateral de conversa, composer, caixa de mensagem, anexos no chat, streaming de resposta, rolagem do chat, chamadas de ferramenta, "pensando", proposta para aprovar, histórico de conversas, vários agentes, ensinar o agente, memória ou regra aprendida, tarefa disparada pelo chat, ou quando disserem que o chat está feio, muito feio, genérico, poluído, confuso, pulando, travando ou piscando. Serve também ao chat entre pessoas (lista de mensagens, composer, leitura, celular).
---

# Chat (índice)

Um bom chat se lê como um documento e se escreve como um editor. A conversa é o centro; o que o agente faz aparece em palavras da pessoa; o que muda dado passa por uma decisão visível.

Vale junto com `th-ui-telas` (primitivos, SCSS, estados, estabilidade, movimento, texto de tela), `th-sidebar` (lista de conversas), `th-capacidades-base` (a base de IA, tempo real e fila) e `th-app-para-agentes` (o que o agente faz sai da mesma declaração de operações do app). Tela nova passa pelo `designer`, com esta skill no briefing.

| Vai fazer... | Leia antes |
|---|---|
| Decidir se é chat; página ou painel; contexto; lista, cabeçalho, transcrição, bolha, turnos | `references/anatomia.md` |
| Desenhar ou redesenhar o visual; "está feio" | `references/direcao-visual-do-chat.md` |
| Caixa de mensagem, teclado, parar e fila, anexos, comandos, modelo, rascunho | `references/composer.md` |
| Rolagem, streaming, Markdown, resposta longa, fontes, ferramentas, trabalho longo, proposta | `references/resposta-e-ferramentas.md` |
| Mais de um agente e passagem entre eles; a pessoa corrige ou ensina; o chat dispara tarefa ou execução | `references/agentes-ensino-e-trabalho.md` |
| Primeira conversa, falhas e limites, voz do agente, privacidade, segredo colado | `references/estados.md` |
| Modelo de dados, API, eventos, retomada, desempenho | `references/base-e-tempo-real.md` |
| Leitor de tela, foco, atalhos, celular | `references/acesso-e-celular.md` |
| O que entra na primeira entrega; capturar, medir e classificar defeitos | `references/conferencia.md` |

## Inegociáveis

1. **Chat só para o que não tem caminho conhecido;** ação conhecida é botão, campo conhecido é formulário, e nada existe só no chat.
2. **Painel e página são a mesma conversa,** com rascunho, leitura e resposta preservados.
3. **O contexto enviado está à vista e se remove.**
4. **Pedido em bolha discreta, resposta em texto solto,** numa coluna de até 46rem, sem avatar e hora repetidos.
5. **O composer nunca trava,** e com fila o que se escreve durante o trabalho entra nela; parar está sempre à vista, guarda o parcial, e um Esc só nunca para.
6. **Enviar ancora o pedido no topo;** a tela só acompanha quem está no fim, e nada move o que a pessoa está lendo.
7. **Nada digitado se perde e nada envia ou aplica duas vezes.**
8. **O trabalho do agente diz o que faz e há quanto tempo,** recolhido, sem nome interno nem JSON; resultado é componente do app.
9. **O que sai do app, apaga, mexe com dinheiro ou acesso só acontece pelo clique num cartão** com antes e depois.
10. **Toda falha aparece onde aconteceu,** com o que foi preservado e a saída.
11. **O turno roda no servidor:** recarregar, trocar de aba e voltar retoma.
12. **Leitor de tela ouve frases prontas,** nunca o texto aos pedaços.
13. **O estado de um trabalho mora num lugar só;** a conversa o mostra ao vivo e traz o resultado de volta.
14. **O agente só guarda o que a pessoa mandou guardar,** dizendo onde vale, e tudo se vê e se remove.
15. **Nada de botão do que o produto ainda não faz.**

## Caminho

1. Decida interface e lugar (`anatomia.md`) e o que o agente lê, muda e nunca faz sozinho (decisão de negócio).
2. Confira o que a base já dá (`base-e-tempo-real.md`); sem id do cliente, parar e retomada, comece por ela.
3. Desenhe todos os estados, não só a conversa cheia.
4. Corte pela primeira entrega de `conferencia.md`, e entregue com a lista dela e as capturas.
