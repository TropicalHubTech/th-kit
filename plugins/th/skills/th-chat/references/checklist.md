# Conferência de um chat

Rode no app de verdade, com o provedor falso roteirizado. Capture e olhe; meça o que tem número.

## 0. Primeira entrega e depois

A primeira entrega é um chat pequeno e inteiro. **O que o produto ainda não faz não aparece:** nenhum botão apagado, em breve ou de enfeite, e nenhum texto do agente prometendo. Cada item de depois entra com a base dele.

| Parte | Primeira entrega | Depois |
|---|---|---|
| Lugar e lista | página ou painel (o que o trabalho pede), lista por recência, nova, excluir | o outro lugar, busca, fixar, renomear, arquivar, compartilhar |
| Transcrição | medidas, bolha e texto solto, Markdown seguro, pedido ancorado, ir para o fim | resposta em peça ao lado, fontes numeradas, versões |
| Composer | texto, Enter e IME, parar, rascunho no navegador; durante o trabalho se escreve e o Enter espera o fim | fila com enviar agora, anexos, `@` e `/`, ditado, modelo |
| Agente | linha viva do que faz, recolhida ao terminar, resultado em componente | plano, subagentes, vários agentes com conversa direta |
| Efeito | cartão de proposta em toda ação com efeito (sem cartão, o agente não age) | ajustar no cartão, lote, aplicar direto com desfazer |
| Estados | carregando, sem conexão, sem modelo, limite, falha no meio, parado | resumo de conversa longa, conversa de outra pessoa, passar para uma pessoa |
| Base | envio idempotente, turno no servidor, parar, recarregar mostra o que já saiu | retomada ao vivo do texto, rascunho na conta, várias abas |
| Acesso | teclado, foco, anúncio à parte, celular | atalhos, ações por toque longo |
| Outros | contexto visível quando o agente o recebe, visual nos dois temas | ensino, avaliação, virtualização |

- O que já existe no app sobe para a primeira entrega: se o pedido pelo chat dispara uma execução, o cartão vivo dela é obrigatório; se há dois agentes com conversa direta, quem fala também.
- A lista de casos e de medidas abaixo vale para o que a entrega tem; o resto se anota como fora.

## 1. Casos a capturar

Cada um na página, no painel e a 375 px; os marcados com * também no tema escuro.

- conversa nova com sugestões reais *; conversa curta; conversa longa com título, lista, código e tabela *
- dois agentes na mesma conversa com a passagem; oferta de guardar regra e a lista do que foi aprendido; cartão de execução rodando, terminado e sem permissão
- pedido enviado (ancorado no topo); resposta no meio do streaming; usuário rolado para cima com o botão de ir para o fim
- ferramentas em andamento e recolhidas; passo com falha; plano de trabalho longo; pergunta do agente
- proposta pendente *, aplicada, recusada, desatualizada, sem permissão
- composer com várias linhas, fichas, anexo subindo e com erro, fila com duas mensagens, linha removida com desfazer, fila parada com e sem resposta em andamento, menu de `@` e de `/`
- sem conexão com mensagem esperando e com proposta pendente, mensagem não enviada de antes, sozinha e junto de uma parada, conversa que não abriu, senha no texto, sem modelo, limite, falha no meio, parado, conversa resumida, conversa de outra pessoa
- nomes enormes, endereço sem espaço, 30 anexos, 50 conversas na lista

## 2. O que medir

- [ ] Coluna até 736 px; linha de 60 a 80 caracteres; corpo nas medidas de `anatomy.md`.
- [ ] Da tecla Enter à mensagem na tela: no mesmo quadro. Sinal do agente em até 100 ms.
- [ ] Durante o streaming: salto de layout zero, elementos substituídos zero, altura que nunca diminui, rolagem parada para quem não está no fim.
- [ ] Composer cresce até o teto e volta a uma linha ao enviar, sem mover a leitura.
- [ ] Recarregar no meio da resposta retoma; segunda aba mostra igual; dois cliques em enviar e em aprovar dão um efeito só.
- [ ] Com 500 mensagens e CPU 4×: metas de `foundation-and-realtime.md`.
- [ ] Um Esc não para o agente; o cartão de uma execução e a tela dela mostram o mesmo estado ao mesmo tempo.
- [ ] Nenhum controle na tela sem função de verdade por trás.
- [ ] Só teclado: escrever, enviar, parar, editar a fila, decidir proposta, trocar de conversa, fechar.
- [ ] Leitor de tela: nada lido letra a letra; resposta, proposta e erro anunciados. Diga o que não testou em leitor e aparelho reais.
- [ ] IME com acento morto e composição asiática não envia; no toque, Enter quebra linha.
- [ ] Nenhum nome interno, identificador, JSON ou mensagem crua de erro em tela.
- [ ] A conferência visual de `chat-visual-direction.md`.

## 3. Defeitos comuns

| Defeito | Gravidade |
|---|---|
| Ação com efeito sem cartão, ou aplicada duas vezes | must-fix |
| Um Esc solto parando o agente | must-fix |
| Botão que não faz nada, ou promessa de algo que não existe | must-fix |
| Conversa e tela da execução com estados diferentes | must-fix |
| Regra guardada sem a pessoa saber, ou que não se acha para remover | must-fix |
| Digitado perdido ou alterado (recarga, falha, troca de conversa, rascunho mascarado) | must-fix |
| Mensagem parada que sai sem a pessoa mandar, ou que parece que vai sair | must-fix |
| Envio duplicado; fechar a aba cancela o trabalho | must-fix |
| A tela puxa quem está lendo para baixo; texto pula ou pisca no streaming | must-fix |
| Enter envia no meio de composição de IME ou no celular | must-fix |
| Falha que some, gira para sempre ou vira resposta do agente | must-fix |
| Dado de outra pessoa em ficha, fonte ou conversa; imagem externa carregada | must-fix |
| Leitor de tela lendo cada pedaço, ou nada | must-fix |
| Nome interno, JSON ou Markdown cru em tela | must-fix |
| Teclado cobrindo o composer; rolagem lateral no celular | must-fix |
| Aviso passageiro cobrindo o composer; desfazer longe da ação | should-fix |
| Marca de alerta no que só tranquiliza | should-fix |
| Composer travado enquanto o agente trabalha; sem parar | should-fix |
| Trabalho sem dizer o que faz; ferramenta sem rótulo | should-fix |
| Contexto enviado sem aparecer | should-fix |
| Linha longa demais, caixas e avatares sobrando, cara de modelo pronto | should-fix |
| Ações em toda mensagem; sugestões genéricas | should-fix |
