# Quadro em colunas (Kanban)

Leia ao criar, redesenhar ou revisar qualquer quadro: tarefas por status, funil, roadmap, fila por etapa. A física do arrasto (seguir o ponteiro, soltar, teclado) está em `arrastar-e-selecionar.md`; ícone e cor da etapa, em `situacoes-e-filas.md`.

## O que o quadro precisa dizer sozinho

Quem nunca viu um quadro entende três coisas em poucos segundos, sem ler ajuda: cada coluna é uma etapa, o trabalho anda da esquerda para a direita, e o cartão se pega e se leva. Se uma delas só se descobre por acidente, o quadro está errado, por mais limpo que pareça.

## A coluna é um lugar

- **Tem corpo próprio:** superfície com fundo, canto e borda discreta, distinta da página, da primeira à última linha da área. Título e cartões soltos no fundo da página não formam coluna: o olho não vê onde uma acaba nem onde soltar.
- **Três planos, sempre nesta ordem:** página, coluna, cartão. O cartão é o mais claro no tema claro e o mais elevado no escuro; a diferença entre planos vizinhos se vê sem procurar, nos dois temas.
- **Altura igual para todas,** até o fim da área, inclusive a vazia: o alvo de soltar é a coluna inteira, cabeçalho incluído, nunca só o espaço entre cartões.
- **Cabeçalho fixo** com a marca da etapa, o nome e a contagem, na mesma posição em todas; a contagem existe também quando é zero. A cor da etapa aparece na marca e, no máximo, num detalhe do cabeçalho: coluna inteira pintada disputa com os cartões.
- **Intervalo constante** entre colunas, nunca menor que o respiro interno delas: cada coluna se lê como uma peça e o conjunto como uma fila. Largura entre 17 e 20 rem.
- **Há mais para o lado:** a coluna seguinte aparece cortada na borda, com sombra ou esmaecer que some no fim da rolagem. Quadro que termina exatamente na borda da janela esconde o resto.
- **Coluna vazia não é buraco:** mostra um lugar de soltar tracejado e discreto, com uma linha que diz o que vai ali e o que fazer. O texto é da etapa, não um genérico igual em todas.
- **Coluna longa rola por dentro,** com o cabeçalho parado e um esmaecer na borda em que há mais.

## O cartão pede para ser pego

- **Parece um objeto:** borda e sombra curta em repouso; com o ponteiro em cima, sobe um pouco, mostra o cursor `grab` e uma alça de pontos. Ao apertar, `grabbing`. O cursor só aparece onde o arrasto de fato começa.
- **Título primeiro,** até três linhas, e depois só o que ajuda a escolher o próximo: quem, quando, sinal de bloqueio ou atraso. Descrição não entra. Informação ausente não deixa espaço reservado.
- **Clique abre, arrasto move:** poucos pixels de folga separam os dois, e soltar um arrasto nunca abre o cartão.
- **Mover sem arrastar:** todo cartão tem um botão de ações, visível no foco, no ponteiro e sempre no toque, com a lista de etapas e a atual marcada. É o caminho do celular, do teclado e de quem não descobriu o arrasto; faz exatamente o mesmo que soltar, inclusive o aviso com desfazer.

## Durante o arrasto

- **Todo o quadro responde ao levantar:** as colunas que aceitam o cartão ganham um contorno leve ao mesmo tempo; a que está sob a mão acende de verdade (fundo e contorno), e só ela. É isso que ensina para onde levar.
- **O lugar de origem fica marcado** com o cartão esmaecido ou um vão tracejado; o quadro não se fecha atrás da mão.
- **O lugar de chegada é mostrado:** um vão tracejado da altura do cartão, entre os vizinhos, ou uma linha de 2 px, um dos dois no app inteiro. Coluna ordenada por regra (votos, prazo) não finge posição: acende inteira e diz que entra pela ordem dela.
- **O que está na mão é o próprio cartão,** com sombra maior e no máximo 2 graus de inclinação, até uns 280 px de largura. Nada de botão nem menu aberto nele.
- **O quadro rola sozinho** perto das bordas, para os lados e dentro da coluna, com a velocidade crescendo com a proximidade.
- **Soltar confirma:** o cartão assenta no lugar, a coluna que recebeu pisca uma vez de leve (até 700 ms), as duas contagens mudam na hora, e o aviso diz de onde para onde, com desfazer. Recusado: volta ao lugar com o motivo. Solto fora de qualquer coluna: volta, sem mudar nada.

## Ensinar uma vez

- Na primeira vez que a pessoa vê um quadro com cartão que ela pode mover, uma dica curta junto do quadro mostra o gesto com uma demonstração pequena (um cartão indo de uma coluna à outra), sem cobrir o trabalho nem travar a tela. Some quando ela move o primeiro cartão ou fecha, e não volta: o registro é da conta, não do navegador.
- Quem só pode ler não vê alça, cursor de pegar, botão de mover nem dica; a tela diz que o quadro é de consulta quando alguém tenta.

## Celular

- Uma coluna por vez quase inteira, com um pedaço da seguinte à vista, encaixe por coluna e um seletor de etapas no alto, com nome e contagem, que leva até ela.
- Tocar e segurar levanta o cartão (cerca de 350 ms, com retorno visível); antes disso o dedo rola. Levantado, o encaixe se desliga e as bordas puxam o quadro.
- O botão de mover fica à vista em cada cartão, com alvo de 44 px.

## Ao vivo

- Cartão movido por outra pessoa anda até o lugar novo com uma marca breve de quem mexeu; não rouba foco, não rola o quadro e não mexe no que está na mão, que espera o soltar.
- Contagem, ordem e coluna vazia acompanham sem recarregar. Filtro que esvazia todas as colunas mantém as colunas e diz isso uma vez, por cima.

## Conferência

- Captura em claro e escuro, com 0, 1 e 40 cartões na coluna, título enorme, 3 e 8 colunas, e 1440, 1024 e 390 px. Com o olho semicerrado, as colunas ainda se distinguem da página.
- Medido: todas as colunas começam e terminam na mesma linha; soltar em qualquer ponto da coluna funciona, inclusive no cabeçalho, na vazia e abaixo do último cartão.
- Assistido quadro a quadro: levantar, atravessar três colunas, soltar no meio, no fim e fora, e desistir com Escape.
- Pelo teclado e pelo botão de mover chega-se ao mesmo resultado, com o leitor de tela dizendo o cartão, a etapa de antes e a nova.
- Alguém que não conhece o app diz, olhando a tela parada, o que são as colunas e como mudar um cartão de etapa.
