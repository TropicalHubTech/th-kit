# Refino visual: 25 regras para acertar o que o olho sente

Leia ao criar, redesenhar ou revisar qualquer tela, e ao julgar uma. Uma tela pode ter o layout certo e ainda parecer amadora: vãos quase iguais, um raio só em tudo, ícone fora da linha do texto, tudo em negrito. Refinar é acertar isso **sem trocar o layout**. Os números daqui são o padrão; onde o design system do projeto diz outro valor, vale o dele, e o desvio é dito a quem pediu.

A numeração é fixa: a `th-julgamento` cobra estas regras uma a uma, pelo número.

## Cantos e formas

1. **O raio acompanha o tamanho.** Quatro degraus que se distinguem a olho: 6 px na etiqueta, 8 no controle pequeno, 12 no controle e no bloco dentro de um cartão, 16 no cartão. Degraus de 2 px (10, 12, 14) parecem erro, não escala.
2. **O raio de dentro nasce do de fora:** raio de fora menos o espaço entre os dois. Menu de 12 com respiro de 4 pede item de 8. Quando a conta dá menos de 4 (cartão de 16 com respiro de 24), use o degrau do tamanho da peça, sempre menor que o de fora.
3. **Cápsula só no que é redondo por natureza:** avatar, contagem, chave, ponto. Botão, rótulo e campo são retângulos de canto arredondado.
4. **Mesmo tipo e tamanho, mesmo raio,** em todas as telas. O seletor ao lado do botão tem o raio do botão.

## Espaço

5. **Escala curta: 4, 8, 12, 16, 24, 32, 48 px.** 6, 10, 14, 20 e 40 saem. Fora dela fica só ajuste óptico, conta de alinhamento e medida de toque, com o motivo ao lado.
6. **Dentro do grupo, menos que entre grupos.** Cada nível sobe pelo menos um degrau: 8 a 12 na linha, 16 entre cartões, 24 do título ao primeiro cartão, 32 ou mais entre partes da página. Título colado no próprio bloco e longe do anterior.
7. **Texto nunca encosta na borda.** Um token só para o respiro de todo cartão (24 px, 16 no celular), nunca um valor por tela.
8. **Vazio tem função.** Caixa com altura mínima para uma frase, cartão de uma linha com rodapé e faixa vazia num tablet largo são vazios sem propósito: a altura vem do conteúdo. Tela vazia: `acabamento-visual.md`.

## Alinhamento e layout

9. **Uma linha de partida por página.** Título, texto, ícone, botão e borda do cartão começam no mesmo x, e o que fica lado a lado tem o mesmo meio, com tolerância de 1 px, medidos com `getBoundingClientRect`. Onde mais se erra está na tabela abaixo.
10. **Uma família de ícones, um traço, poucos tamanhos,** cada um com seu papel (16 em linha pequena, 18 a 20 ao lado de texto, 24 em destaque), em coluna de largura fixa para os textos começarem juntos. Espaço entre letras é o da fonte: nada de maiúsculas espaçadas em rótulo.
11. **Nível se mostra com recuo.** O subitem começa na coluna do texto do pai, com linha de ligação se houver três ou mais. Menu de um nível só não ganha recuo. Medidas: `th-sidebar`.
12. **Nem tudo é cartão, e cartões não são todos iguais.** Item sem nada dentro é linha de um cartão só; ganha cartão próprio quem tem conteúdo. Parede de cartões iguais com uma frase cada vira lista.

## Tipografia e hierarquia

13. **Cada área tem um foco.** Desfoque a captura: o que sobra em cada área é o que importa? O título da parte é maior que o nome das linhas dela (18 contra 15 px), e não só mais forte. O que é secundário encolhe, vai para o detalhe ou sai.
14. **Negrito é exceção.** Seminegrito no título e no que pede ação; nome de linha em 500; o resto em 400. O mesmo papel tem o mesmo peso em todas as telas, e o que não pede nada nunca pesa mais do que o que pede.
15. **Apoio recua sem sumir:** um tom mais apagado e um tamanho menor, com contraste de 4,5:1 nos dois temas e no mínimo 12 px. O apoio nunca é mais forte que o título da própria linha.
16. **Número principal grande, número em coluna alinhado.** `tabular-nums`, à direita na coluna, a mesma quantidade de casas, a unidade perto. A variação vai numa etiqueta ao lado, e não disputa. Formatos: `formatar-dados.md`; indicadores: `th-dashboard`.

## Cor e enfeite

17. **Sem gradiente azul-roxo e sem brilho por hábito.** Gradiente só se for da marca, num papel só.
18. **Ícone genérico não tem fundo.** O fundo colorido em todos apaga a diferença entre eles. Ganha fundo ou contorno só o que se confunde sem ele (produção cheia, teste tracejado) ou é a marca de alguém. Tirou o fundo, o ícone encosta na linha de partida, e a coluna encolhe junto.
19. **Uma borda por separação.** Cartão dentro de cartão vira bloco com fundo leve ou só espaço. Onde o espaço já separa, a linha sai: linha entre partes de página que já são cartões está sobrando.
20. **Sombra só no que flutua** (menu, diálogo, item na mão): larga, baixa e transparente, na cor do fundo e nunca preta. Cartão parado se separa por plano e linha fina.
21. **Estado nunca só pela cor:** ícone com desenho próprio mais palavra. Em tons de cinza ainda se entende. Onde só cabe o ícone, o caso normal fica só com ele, e o que pede ação mantém a palavra.

## Identidade

22. **A primeira tela não é a de todo mundo.** Quatro indicadores em cima, gráfico no meio e tabela embaixo é o modelo pronto: comece pelo que a pessoa vem fazer ali.
23. **O estilo vem do uso.** Ferramenta de trabalho o dia todo é densa e quieta; página que se visita uma vez pode ser expressiva. Direção: `direcao-visual.md`.
24. **Só conteúdo real.** Nenhum dado, função, botão ou frase que o produto não tenha. Demonstração usa dado inventado com cara de verdadeiro, nunca de cliente.
25. **Uma casa só.** Marca, tipografia, controles e gestos iguais em todas as telas: mudou uma, leve às irmãs na mesma entrega. Troca que para no meio reprova.

**Quando a marca e a regra discordam, vence a marca** (na Tropical Hub, a `th-2027`: gradiente laranja e magenta no botão principal, barra verde). Liste o conflito para quem pediu, em vez de decidir calado.

## Onde o alinhamento mais falha

| Lugar | O erro | O certo |
|---|---|---|
| Botões ao lado do título da página | Centrados na altura deles, uns 4 px acima do título | A linha do título e a dos botões têm a mesma altura mínima |
| Botão sem contorno, seta de voltar | O respiro do botão empurra o texto 12 a 16 px para dentro | Recuo negativo do tamanho do respiro: quem alinha é o texto |
| Título e "fechar" do diálogo | Meios diferentes em 2 a 3 px | O título tem a altura mínima do botão |
| Avatar numa coluna de ícones | Maior que a coluna, tira o texto da linha | Avatar do tamanho da coluna |
| Situação e ação em linhas diferentes | Cada linha começa num x, conforme o texto da ação | Colunas iguais em todas as linhas, a da ação com largura fixa |
| Cartão no celular | Mais largo que o título | A mesma margem do título |
| Marca ao lado do nome, no celular | O ícone cai sozinho na linha de baixo | Espaço que não quebra entre a última palavra e ele |
| Largura de tablet | Metade das telas com uma margem, metade com outra | Uma margem só nessa faixa |

## Passo a passo

1. **Fotografe antes de mexer,** as telas todas, com dados iguais aos que vai usar no fim:
   ```bash
   bun <pasta desta skill>/scripts/screens.ts <endereço> / /pessoas /ajustes --state=<login.json> --out=<pasta>
   ```
   Rode da raiz do projeto, que precisa ter o `playwright`; `--state` é a sessão salva dele. Sai cada tela em 1440 × 900, 820 × 1180 e 390 × 844, clara, escura e inteira, e uma contagem de raios, espaços fora da escala, pesos, ícones com fundo, sombras e cartão dentro de cartão. A contagem é pista; quem decide é o olho.
2. **Corrija pela base:** token, depois primitivo, depois tela. Um token para o respiro do cartão e uma escala de raios resolvem a maior parte sem tocar em tela nenhuma.
3. **Fotografe de novo e abra as imagens,** no computador, no tablet e no celular. Olhe também 320 px, nome longo, diálogo e menu abertos, vazio e erro. Achou, corrija e fotografe outra vez: código lido não prova tela.
4. **Preencha a tabela** `regra | computador | tablet | celular | o que se viu`, com as 25 linhas.
5. **Mostre o antes e o depois** com valor medido e a mesma tela, tamanho e dados, com marcas numeradas. Diga o que já estava certo e o que quase não mudou: regra que já era cumprida não é melhoria.
