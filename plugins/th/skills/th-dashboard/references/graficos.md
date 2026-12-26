# Gráficos

## Qual

| Pergunta | Forma |
|---|---|
| Como evoluiu, com muitos pontos | Linha, até 4 séries |
| Quanto foi em cada mês, com poucos pontos | Colunas |
| Do que o total de cada mês é feito | Colunas empilhadas, até 4 partes |
| O total e o resultado de cada mês | Colunas com uma linha por cima, mesma unidade e mesmo eixo |
| Quem é maior | Barras horizontais em ordem, com o valor na ponta |
| Quanto do limite já foi | Medidor em barra |
| Parte de um todo, até 4 partes, uma vez | Barra única dividida; rosca só com o total no centro |
| Muitos itens por muitos meses | Matriz de calor com o valor escrito |
| Relação entre duas medidas | Dispersão |

Pizza com mais de quatro fatias, radar, velocímetro, 3D e dois eixos de valor não se usam. Duas unidades são dois gráficos alinhados pelo mesmo eixo de tempo.

Série que é a conta de outras (lucro = receita − custo) pode ser mostrada como o espaço entre elas em vez de mais uma linha. Se quem usa pediu as linhas, elas ficam, com uma em evidência e as outras recuadas.

## Forma pela quantidade de pontos com dado

| Pontos | Linha do tempo |
|---|---|
| 0 | Sem gráfico: uma frase com o motivo e o próximo passo, no mesmo quadro |
| 1 | O número e a composição dele, na largura toda; sem eixo de doze meses |
| 2 a 5 | Colunas, só com o trecho que tem dado e o período seguinte como espaço marcado |
| 6 ou mais | Linha ou área |

- O eixo cobre o trecho útil: do primeiro ponto com dado até hoje. Meses sem medição antes do começo não ocupam a tela; o texto diz desde quando se mede.
- A pessoa que olha o ano inteiro e precisa ver os meses que faltam recebe os doze, com os futuros em tom apagado e rotulados.
- A troca de forma vem do dado, no mesmo componente e no mesmo quadro, e legenda, cor, dica e tabela não mudam.

## Eixo e grade

- Colunas, barras e áreas partem do zero. Linha pode partir de outro valor só quando a variação pequena é a pergunta, com o começo do eixo escrito.
- De 3 a 5 marcas em valores redondos, texto de 12 px, à esquerda; a unidade compacta e uma vez só. A escala tem folga de 5 a 10% acima do maior valor.
- Só linhas horizontais, 1 px, quase invisíveis; a do zero um pouco mais forte. Sem moldura nem linha vertical, exceto a do ponto sob o cursor.
- Rótulo de tempo nunca inclinado: pule rótulos até caber.

## Marcas

- Linha de 2 a 2,5 px, pontas arredondadas, segmentos retos ou curva monótona que não passa do valor. Pontos só no último, no escolhido, quando há poucos e em todo valor isolado entre dois buracos, que sem o ponto não se vê.
- Área: preenchimento da própria cor, de 12 a 18% no alto a zero na base, só na série em evidência. Duas áreas sobrepostas viram lama.
- Coluna: largura de 45 a 65% do espaço do período, no máximo 56 px, canto de 4 px só na ponta do valor, 2 px de vão entre partes empilhadas.
- Período em curso: a mesma cor com hachura, contorno ou trecho tracejado, e a palavra que o identifica.
- Referência (contratado, meta, média): linha tracejada fina com o nome na ponta, uma só.

## Cor

- **Categoria:** tons distintos em ordem fixa; a mesma série tem a mesma cor em toda página, no cartão, na tabela e na dica. Tirar uma série não repinta as outras.
- **Intensidade:** um tom só, do claro ao escuro. **Dois lados de um zero:** dois tons com neutro no meio.
- **Situação:** verde, âmbar e vermelho só para situação, com ícone, texto ou marca. Não os use como série.
- Uma série em evidência em cor cheia e o resto recuado lê melhor que três cores fortes disputando.
- A paleta sai dos tokens do design system. Confira com `bun scripts/check-palette.ts --surface "#fff" "#2a6fdb" "#d9741a"`, no claro e no escuro. O tema escuro tem passos próprios, não a inversão.
- Texto usa cor de texto; a cor da série fica na marca ao lado.

## Rótulo, legenda e dica

- Uma série: o título basta. Até quatro linhas: nome na ponta, afastados quando se tocam. Sobrepondo, legenda no alto, na mesma ordem das séries.
- Valor escrito no gráfico só no que importa: último, maior, o que estourou. Com até seis colunas, em todas.
- **Dica:** uma por período, com o nome do período, todas as séries na ordem do gráfico, valor exato alinhado à direita e a conta quando houver. Segue o ponto mais próximo na horizontal, a área de captura é a coluna inteira, não cobre o ponto nem sai da tela.
- A dica repete o que a tabela tem; nada existe só no hover.

## Movimento

- Entrada uma vez, até 500 ms: linha se traça, coluna cresce da base. Recarregar o dado não repete.
- Dado novo leva a marca do valor antigo ao novo, de 200 a 300 ms, com chave por série e período. Eixo e marcas mudam juntos.
- Com movimento reduzido, troca direta.

## Construção

- Primitivo próprio em SVG ou biblioteca já no projeto; não acrescente uma para um gráfico. O primitivo recebe séries, período, unidade e o ponto em curso, e decide a forma.
- Largura medida pelo contêiner, com a altura fixa por token; texto nunca escala com o SVG.
- Lista longa (mais de 2 pontos por pixel): reduza preservando picos.
