# Direção visual do chat

Leia antes de desenhar ou redesenhar. O método (palavras de referência, tokens, conferência do que parece modelo pronto) está em `th-ui-screens/references/visual-direction.md`; aqui está o que muda numa conversa. Tokens do projeto mandam; os números abaixo são o ponto de partida.

## 1. O que faz um chat parecer bonito

Um chat bonito parece **um bom documento com uma boa caixa de escrever**. O conteúdo é o desenho; a interface quase some.

- **Uma coluna, muito respiro, nenhuma caixa sobrando.** A hierarquia vem do espaço entre turnos e da forma do pedido, não de bordas. Coluna de até 46rem e ritmo de 12, 24 e 40 px (`anatomy.md`).
- **A letra é o principal acabamento:** 16 px com linha 1,6 na página, peso normal, negrito raro, títulos pequenos (18, 16, 15) com mais espaço acima (24 px) do que abaixo (8 px).
- **Uma cor de destaque, em pouco lugar:** botão de enviar, foco, link, sinal de que se aguarda a pessoa. Todo o resto é neutro. Cor de estado só onde há estado.
- **Três superfícies, não mais:** o fundo da conversa; um degrau acima para o pedido, o bloco de código e a caixa de ferramenta; e a elevada, para o composer, o menu e o cartão de decisão. Uma sombra suave só na elevada.
- **Raios em família, pelos tokens do app:** o maior raio de superfície do app no composer e na bolha, o do cartão em cartão e código, o do botão em linha, botão e ficha. Dois deles podem ser o mesmo; valor novo só para o chat, nunca. App sem tokens de raio começa em 16, 12 e 8 px. Raio de dentro é o de fora menos o respiro.
- **O composer é a peça mais bem-acabada da tela:** borda de 1 px, respiro de 12 a 16 px, sombra leve, botão de enviar redondo ou quadrado de cantos, de 32 px (44 px de alvo no toque), que só ganha a cor quando há o que enviar.
- **Alinhamento único:** texto da resposta, título de passo, cartão e composer começam na mesma linha vertical; o que é maior que a coluna passa igual dos dois lados.
- **Ícones de um conjunto só,** finos, 16 ou 20 px, onde dizem algo.

## 2. O que faz parecer genérico ou feio

| Sinal | Em vez disso |
|---|---|
| Degradê roxo, brilho, faíscas, borda animada para dizer "IA" | o nome, um sinal pequeno e constante, e o conteúdo |
| Bolha nos dois lados, com avatar e hora em cada uma | pedido em bolha discreta, resposta solta |
| A conversa dentro de um cartão dentro de outro, com bordas | coluna direto no fundo |
| Texto de ponta a ponta numa tela larga | coluna de 46rem |
| Tudo do mesmo tamanho e colado | a escala de espaços de `anatomy.md` |
| Saudação enorme com quatro cartões iguais | uma linha e até 4 sugestões reais em fichas ou linhas |
| Barra de botões em todas as mensagens, emojis, selos | ações no último turno, o resto no passar do mouse |
| JSON, nome de ferramenta, identificador | componente do app e rótulo em português |
| Cabeçalho pesado com avatar, subtítulo e modelo | uma linha com título e quatro botões no máximo |
| Três pontinhos saltando para sempre | o que está fazendo, e há quanto tempo |
| Cor de fundo na resposta ou cores por participante | neutro |

## 3. Movimento

- **Mensagem enviada:** entra com opacidade e 6 px de baixo para cima, em 180 ms, desacelerando. Só a que chega; abrir conversa não anima nada.
- **Resposta:** o texto surge sem cursor piscando pesado; se houver marca de andamento, é um ponto quieto no fim. Palavra nova pode esmaecer em até 120 ms, nunca deslizar.
- **Cartão e linha de ferramenta:** abrem em altura e opacidade, 200 ms; troca do rótulo vivo em fade de 120 ms no mesmo lugar.
- **Composer:** cresce sem atraso (a altura acompanha a digitação sem transição); do centro ao pé na primeira conversa, 250 ms.
- **Botão enviar e parar:** um ícone esmaece no outro na mesma caixa.
- Nada em loop sobre o texto; com movimento reduzido, só opacidade.

## 4. Claro e escuro

- Os dois nascem juntos, por tokens. No escuro as superfícies **clareiam** ao subir, a sombra quase não conta e a borda fina assume; fundo não é preto puro nem o texto branco puro.
- Destaque de código com um tema para cada modo, sem bloco escuro gritando na tela clara.
- Contraste de texto 4,5:1, inclusive o apagado; borda de campo e foco 3:1.

## 5. Antes de aprovar o desenho

- Capture conversa vazia, curta, longa com código e tabela, trabalhando com ferramentas e com proposta, nos dois temas, na página, no painel e a 375 px.
- Desfoque a captura: aparecem só os pedidos, a decisão pendente e o composer? Se caixas e ícones competem, tire.
- Compare com o resto do app: letra, raio, cor e botão são os mesmos. Chat que parece outro produto está errado.
