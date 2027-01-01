---
name: th-dashboard
description: Como desenhar e construir dashboard, painel de números e gráfico na Tropical Hub, do cartão de indicador à página inteira. Traz a anatomia da página, a peça de abertura que junta números e gráfico, a escolha do gráfico pela pergunta e pela quantidade de dado, o que fazer com um mês só, período incompleto ou nenhum dado, filtro que não desloca a tela, simulação de combinações em dev e homologação, cores conferidas por script e a lista de conferência. Use ao criar, redesenhar, polir, auditar ou revisar dashboard, painel, visão geral, mesa de controle, relatório com gráfico, KPI, indicador, cartão de número, sparkline, gráfico de linha, barra, coluna, área, rosca, matriz de calor ou medidor, em app, artefato ou documento, e quando disserem que o painel está feio, espalhado, desalinhado, vazio, sem destaque, genérico, que o gráfico está feio ou que a tela pula ao filtrar.
---

# Dashboard (índice)

Um dashboard responde a uma pergunta de alguém que vai agir. Ele abre com a resposta, mostra o número que a sustenta, a evolução que a explica e a lista de onde agir, nessa ordem, como uma peça só.

Vale junto com `th-ui-screens` (primitivos, SCSS, estados, estabilidade, tabela, texto e formato de número). Tela nova ou redesenho passa pelo `designer`, com esta skill no briefing. Documento e deck: também `th-documents`.

| Vai fazer... | Leia antes |
|---|---|
| Decidir o que entra; ordem, grade, alturas, superfície; painel lateral; "espalhado", "desalinhado" | `references/anatomy.md` |
| Número em destaque, cartão de indicador, comparação, meta, sparkline; "sem destaque" | `references/metrics.md` |
| Qualquer gráfico: qual usar, eixo, cor, legenda, dica, movimento; "gráfico feio" | `references/charts.md` |
| Um mês só, período em curso, buraco, zero, nada a mostrar, carregando, recusado, velho | `references/sparse-data-and-states.md` |
| Filtro, período, busca, clique que aprofunda, exportar, endereço, celular, teclado; "a tela pula" | `references/filters-and-interaction.md` |
| Ver o painel em qualquer condição, em dev, teste ou homologação; preparar demonstração ou revisão | `references/simulating.md` com `th-simulator` |
| Entregar ou revisar | `references/checklist.md` |

## Inegociáveis

1. **Uma página, um público, uma pergunta.** Indicador que não muda nenhuma decisão sai.
2. **A resposta vem em palavras, antes dos números,** e muda com o dado.
3. **Um indicador domina.** Tamanhos iguais para tudo é a ausência de decisão.
4. **Números e gráfico da mesma história moram na mesma superfície.** Bloco solto no fundo, separado só por linha fina, lê como espalhado.
5. **Blocos lado a lado têm o mesmo topo e a mesma base,** com qualquer quantidade de dado. Se um não tem conteúdo para a altura, a grade muda; o buraco não fica.
6. **A forma do gráfico depende de quantos pontos têm dado.** Linha com um ponto é defeito.
7. **Desenhe primeiro com pouco dado,** depois com o ano cheio. O primeiro dia de uso é o que a pessoa vê.
8. **Nada muda de lugar ao filtrar:** título, busca, filtros, cabeçalho e exportar ficam onde estavam; o vazio ocupa só o corpo da lista.
9. **Coluna começa no zero,** nunca dois eixos de valor, nunca 3D, nunca suavização que inventa valor.
10. **Período em curso é marcado como tal** e nunca se compara com um período inteiro sem dizer.
11. **Cor segue a coisa, não a posição;** risco e estouro têm cor própria e um segundo sinal.
12. **Todo número tem unidade, período e base de comparação, ou diz por que não tem.** Comparação inventada é pior que nenhuma.
13. **Todo número leva a algum lugar:** ao que o compõe, com o mesmo período e filtro.
14. **O gráfico tem versão em tabela** e se lê pelo teclado.
15. **Dado restrito não chega ao navegador de quem não pode ver;** a página dessa pessoa é desenhada, não é a outra com buracos.
16. **Em dev, teste e homologação o painel se simula:** a pessoa combina meses, quantidade, situação, papel e estado e vê a tela de verdade naquela condição. Em produção, nunca.

## Caminho

1. Escreva quem lê, a pergunta e a ação de cada bloco (`anatomy.md`). O que o cálculo significa é regra de negócio: não invente meta, comparação nem limite.
2. Liste as quantidades reais: um registro, poucos, muitos; um mês, três, doze; negativo; nome longo.
3. Escolha a forma de cada bloco (`charts.md`) e o que ela vira com pouco dado (`sparse-data-and-states.md`).
4. Defina a paleta de séries e rode `scripts/check-palette.ts` no claro e no escuro.
5. Faça a simulação das combinações (`simulating.md`) antes do acabamento: é com ela que se desenha, se captura e se aprova.
6. Desenhe, capture os casos de `checklist.md` e corrija até todos passarem.
