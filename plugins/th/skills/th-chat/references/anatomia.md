# Anatomia: onde o chat mora e o que cada parte faz

Leia ao decidir se é um chat, onde ele fica e ao montar lista de conversas, cabeçalho e transcrição. O composer está em `composer.md`; a resposta, o trabalho do agente e a proposta, em `resposta-e-ferramentas.md`; cor, letra e movimento, em `direcao-visual-do-chat.md`. Vale para conversa com agente; o que é marcado "entre pessoas" serve ao chat sem IA.

## 1. Chat ou outra interface

Conversa custa digitar, ler e adivinhar o que pedir. Ela só ganha quando o caminho não é conhecido antes.

| A pessoa quer | Interface |
|---|---|
| Fazer uma ação conhecida sobre um registro (aprovar, atribuir, mudar situação) | Botão ou menu no próprio registro |
| Preencher campos que o sistema já conhece | Formulário, com o agente preenchendo se ajudar |
| Ajustar um registro olhando a lista | Painel lateral ou edição no lugar |
| Ver, comparar, filtrar muitos registros | Tabela ou cards |
| Perguntar, investigar, juntar dados de vários lugares, redigir, um trabalho de várias etapas em que o próximo passo depende do anterior | Chat |

- **Nada existe só no chat.** O que o agente faz também tem caminho pela tela: conexão com o modelo cai, e procurar um botão é mais rápido que escrever.
- **A entrada nasce no lugar do trabalho:** um botão no registro abre o chat já com aquele registro no contexto.
- **Um agente como porta padrão.** Vários assistentes espalhados com nomes e lugares diferentes confundem. Falar direto com um especialista, quem fala e passagem entre agentes: `agentes-ensino-e-trabalho.md`.
- **Conversa que precisa de campo vira campo:** quando o agente precisa de data, pessoa ou escolha entre poucas opções, ele mostra o seletor do app na própria transcrição, em vez de pedir que a pessoa digite.

## 2. Página e painel lateral, a mesma conversa

- **Página** para trabalho longo e para achar conversas antigas. **Painel ao lado** para usar o agente sem largar o que se está fazendo.
- **É o mesmo componente e a mesma conversa.** Alternar mantém rascunho, anexos, posição de leitura e a resposta em andamento; nada reinicia. A página tem endereço próprio por conversa, e o painel lembra aberto ou fechado, largura e conversa ao navegar e recarregar.
- **Painel:** 400 px de largura inicial, redimensionável de 360 a 640 px (`th-ui-telas/references/arrastar-e-selecionar.md`), largura guardada por pessoa. A partir de uns 1200 px de janela ele empurra o conteúdo, para nada ficar escondido atrás; abaixo disso vira folha por cima; no celular, tela inteira.
- **Sem lista de conversas fixa no painel:** um botão de histórico no cabeçalho abre a lista no lugar da transcrição e volta. Duas colunas em 400 px não cabem.
- **Abrir e fechar tem botão visível e atalho declarado** que não colide com o navegador; Esc fecha o painel quando não há menu nem resposta a parar (ordem do Esc em `composer.md`), e o foco volta ao gatilho.

## 3. Contexto visível e removível

- **Tudo o que o agente recebe sobre a tela aparece** como ficha dentro da caixa do composer, acima do texto: ícone do tipo, nome do registro e botão de remover. Contexto escondido faz a resposta parecer adivinhação, ou vazar o que a pessoa não queria mandar.
- **A ficha da tela atual entra sozinha** e acompanha a navegação, valendo para a próxima mensagem. A que a pessoa anexou à mão fica até ela tirar. Removida a automática, ela não volta naquela página.
- **A mensagem enviada guarda as fichas** com que foi: quem relê sabe sobre o que se perguntou. Ficha leva ao registro; registro que a pessoa não pode mais ver mostra isso, sem o nome.
- **Mais de 3 fichas viram uma** com a contagem, que abre a lista.

## 4. Lista de conversas

Largura, tokens e alinhamento pela skill `th-sidebar`.

- **Ordem:** fixadas, depois por recência em grupos (hoje, ontem, últimos 7 dias, últimos 30, por mês). Comparadas três soluções: recência agrupada com fixadas, pastas ou projetos, e conversa presa a um registro. A recência é a base, porque conversa se procura por "quando falei disso" e não exige arrumar nada; pasta só quando a pessoa pede; e a conversa que nasceu de um registro aparece também nele, que é onde vão procurar.
- **Uma linha por conversa:** o título, e um único sinal quando há desvio, nesta ordem: espera a sua decisão, falhou, trabalhando, resposta não lida. Sem prévia da última mensagem, sem hora, sem avatar.
- **Título sai do primeiro pedido,** curto e dizendo o assunto, e a pessoa renomeia no lugar. Título que muda sozinho depois faz a pessoa perder a conversa: gere uma vez.
- **Busca no topo** procura no título e no texto, e abre a conversa na mensagem achada, destacada.
- **Ações no passar do mouse e no foco:** renomear, fixar, arquivar, excluir. Excluir se desfaz por alguns segundos.
- **Nova conversa** é o botão principal da lista, com atalho; numa conversa ainda vazia ele só foca o composer, sem criar outra.

## 5. Cabeçalho

Uma linha, com a altura da barra do app. À esquerda, o sinal do agente e o título da conversa (o nome do agente, se ela é nova). À direita, no máximo quatro botões de ícone: no painel, histórico, nova conversa, expandir e fechar; na página, nova conversa e o menu da conversa.

- **Quem é:** nome e um sinal único e constante de que é IA, nunca nome ou foto que passe por gente.
- **O que alcança:** o sinal do agente é um botão (o acesso) que abre uma lista curta, nas palavras da pessoa, do que o agente lê, do que ele pode mudar e do que sempre pede aprovação. Vem da declaração do assistente (`th-capacidades-base`), nunca escrito à mão.
- **Estado só no desvio:** sem conexão, desligado, no limite. Ligado e normal não se mostra.
- **Nome do modelo não é título.** Escolha de modelo mora no composer, quando existe.

## 6. Transcrição

### Coluna e ritmo

| Medida | Página | Painel e celular |
|---|---|---|
| Largura máxima da coluna | 46rem (736 px), centrada | a do painel |
| Margem lateral mínima | 24 px | 16 px |
| Corpo do texto | 16 px, linha 1,6 | 15 px no painel, 16 px no celular; linha 1,55 |
| Entre parágrafos e blocos da mesma resposta | 12 px | 12 px |
| Entre o pedido e a resposta dele | 24 px | 20 px |
| Entre um turno e o próximo pedido | 40 px | 32 px |

- **Texto corrido fica entre 60 e 80 caracteres por linha.** Tabela e código podem passar da coluna até a largura do contêiner; o texto não.
- **O composer tem a largura da coluna** e fica no pé, com a transcrição rolando por trás dele sobre um fundo opaco e um esmaecer curto na borda.
- **Conversa curta começa no topo,** não grudada no pé: quem lê começa de cima, e a resposta cresce para baixo sem empurrar o que já está ali.

### Bolha e texto solto

Comparadas: bolha dos dois lados (mensageiros), tudo em linha com avatar e nome (canais de equipe), e bolha só no pedido com resposta solta (assistentes). Com agente, a terceira: a resposta é longa, tem título, tabela e código, e uma bolha a aperta e enfeita; o pedido é curto e a bolha é o marco que a pessoa acha ao rolar.

- **Pedido da pessoa:** bolha discreta, à direita, no máximo 80% da coluna, tom neutro um degrau acima do fundo, sem borda, sem sombra, sem a cor da marca cheia. Quebras de linha preservadas. Acima de umas 12 linhas, recolhe com um botão de ver tudo.
- **Resposta do agente:** texto solto na coluna inteira, sem bolha, sem caixa, sem fundo. Caixa fica para o que é objeto: proposta, resultado de ferramenta, arquivo, código.
- **Entre pessoas, a dois:** bolhas, a sua à direita, e a cor da marca pode ser a do lado da equipe quando ela é o que diz quem fala (`conversa-com-cliente.md`). **Em grupo:** linhas à esquerda, avatar e nome só no começo de cada grupo; mensagens do mesmo autor em até 5 minutos se juntam, com 2 px entre elas e 16 px entre grupos.

### Turno, datas e quem fala

- **Turno** é o pedido e tudo o que o agente fez até terminar: trabalho, texto, cartões. As ações (copiar, refazer, avaliar) aparecem uma vez por turno, no fim.
- **Sem avatar nem nome repetidos numa conversa a dois:** a posição e a forma já dizem quem falou. Com mais de um participante ou mais de um agente, avatar e nome no começo de cada grupo. Cada mensagem leva um rótulo só para leitor de tela com o nome de quem fala.
- **Várias pessoas e o agente:** ele responde só quando é chamado, e o que traz respeita o que todos ali podem ver; resultado montado com o acesso de uma pessoa só entra no grupo depois que ela confirma.
- **Com agente, divisor de dia** quando o dia muda, centrado e apagado, e **hora** só ao passar o mouse, no foco e no toque na mensagem, sem mexer no layout, sempre no fuso da pessoa (`th-ui-telas/references/formatar-dados.md`). **Com cliente ou colega,** dia e hora juntos no começo de cada grupo, no lugar do divisor.
- **Eventos da conversa** (agente trocado, contexto resumido, parada pela pessoa) são uma linha apagada na transcrição, no ponto em que aconteceram.

### Só entre pessoas

- **Quem está escrevendo** é uma linha no lugar reservado acima do composer, sem empurrar a lista.
- **Lido** aparece uma vez, na última mensagem lida, nunca em todas; não lidas começam num divisor.
- **Responder citando** mostra o trecho acima da resposta e leva ao original. Mensagem editada leva a marca de editada; apagada deixa o lugar dizendo que foi apagada.

### O que não entra

Cartão em volta da conversa, linha entre mensagens, fundo alternado, degradê, brilho ou ícone de IA em cada resposta, selo repetido, aviso de "a IA pode errar" embaixo de cada resposta (um, pequeno, junto do composer, basta), barra de ações visível em todas as mensagens antigas, horário em todas.
