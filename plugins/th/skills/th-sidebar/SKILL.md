---
name: th-sidebar
description: Regras da Tropical Hub para barra lateral (sidebar), menu lateral, painel de navegação, trilho de ícones e gaveta no celular. Traz a geometria por tokens (um eixo para todo ícone, uma borda para todo rótulo, direita espelhando a esquerda), as receitas de cada região (marca e troca de espaço, abas, seções, árvore, contagem, ladrilho colorido, cartão de uso, cartão do usuário, trilho duplo), o recolhimento para trilho sem nada pular, e a lista de conferência medida no navegador. Inclui o catálogo de modelos de barra (fixa, abraço ou moldura em volta do app, flutuante, trilho, trilho duplo, gaveta, topo com barra contextual) e a regra de mostrar os modelos num artefato para a pessoa escolher antes de desenhar, e como dividir os itens em grupos que abrem e fecham. Use ao criar, redesenhar, polir, auditar ou revisar qualquer sidebar ou menu lateral, ao acrescentar uma tela ou um link a ela, e quando disserem que a barra lateral está torta, desalinhada, feia, poluída, cheia, misturada, sem ordem ou que pula ao recolher.
---

# Barra lateral

Uma barra lateral bonita é quieta e exata: fundo neutro, ícones finos no mesmo eixo, texto na mesma borda, um único item ativo e cor só onde ela quer dizer algo. O alinhamento não se ajusta no olho: sai de poucas medidas, e tudo o mais é conta.

Vale junto com `th-ui-telas` (primitivos, SCSS, Huge Icons, animação) e com o orçamento de ruído dela (a referência de poluição visual). Onde uma regra de ruído aparecer aqui, é só a aplicação à barra.

- Exemplo pronto e medido: `examples/sidebar.html`, aberto direto no navegador. É referência de geometria e de visual, em HTML puro; no projeto, recrie com os primitivos da casa e SCSS.
- Dividir os itens em grupos, abrir e fechar, o que muda por papel e no celular: leia `references/grupos.md` antes de criar uma barra ou de acrescentar item a uma que já existe.
- Recolher para trilho ou abrir como gaveta: leia `references/recolher.md` antes de escrever.
- Escolher o modelo (fixa, abraço, flutuante, trilho, trilho duplo, gaveta, topo com barra contextual) e mostrar as opções num artefato antes de desenhar: `references/modelos.md`.

## 1. Caminho

**Barra nova**
0. Mostre de 4 a 6 modelos num artefato e espere a escolha (`references/modelos.md`), salvo se a pessoa já disse qual quer.
1. Liste o que entra, corte (seção 2) e **agrupe** (`references/grupos.md`), já pensando no papel que vê mais itens. Só depois desenhe. A barra nasce com grupos, mesmo que hoje tenha poucos itens: agrupar depois muda o lugar de tudo o que a pessoa já decorou.
2. Ponha os tokens (seção 3) no contêiner que envolve a barra **e** a barra superior da página, porque as duas dividem a mesma altura.
3. Monte cada região pelas receitas (seção 5). Nenhum número solto que um token expresse.
4. Estados e movimento (seção 6), recolhimento (`references/recolher.md`).
5. Meça no navegador (seção 8).

**Barra existente**
0. Conte os itens que o papel com mais acesso vê. Mais de 7 sem título, ou itens de assuntos diferentes em sequência, é o primeiro defeito a corrigir: agrupe (`references/grupos.md`) antes de tratar alinhamento.
1. Meça antes de mexer: centro X de cada ícone, marca e avatar; borda esquerda de cada rótulo; centro X do que fica à direita; vão entre linhas; altura do cabeçalho e da barra superior.
2. Encaixe os números medidos nos tokens e troque cada valor solto pelo token.
3. Corrija região por região até as cinco regras da seção 4 valerem, e meça de novo.

## 2. O que entra

De cima para baixo, nesta ordem, só o que o produto tem de verdade:

1. **Marca ou espaço de trabalho**, com troca se houver mais de um; à direita, no máximo três ações globais (busca, avisos, recolher).
2. **Ação principal** (criar algo) **ou** um par de abas que troca o modo da barra. Nunca os dois.
3. **Navegação principal** sem título: de 3 a 6 itens, só o que quase todo mundo abre todo dia, por frequência de uso.
4. **Grupos com título** para todo o resto, por assunto: de 2 a 5 itens cada, no máximo 4 grupos. O que se configura uma vez fica no último, que nasce fechado. Grupo vazio some; com um item só, perde o título.
5. **Rodapé fixo**, separado por espaço: um cartão de situação (opcional), links de apoio (documentação, suporte, configurações) e o cartão do usuário.

- Tela nova entra num grupo que já existe, nunca solta no fim da barra. Não cabe em nenhum: reveja os grupos antes de criar outro.
- Nada aparece em dois lugares. O que está no menu do usuário não se repete nos links de apoio.
- Contagem só onde a quantidade muda o que a pessoa faz. Número discreto, sem caixa, some no zero. Quantidade que só informa vai para a página.
- Sinal de atenção é um ponto, no máximo um por linha, e nunca junto da contagem.
- Etiqueta de texto ("novo", "IA", ambiente no ar) em no máximo duas linhas da barra inteira, e só enquanto a distinção importar.
- Cartão de situação (uso, limite, período de teste) é um só, e só quando a pessoa pode agir sobre ele.

## 3. Tokens

Sete medidas à mão; o resto é conta. Mudar `--sb-row` redimensiona a barra inteira sem desalinhar. Num projeto que já tem tokens, as sete apontam para eles (espaço, raio, tamanho de ícone e duração do repositório) e os valores abaixo são só o ponto de partida. Desvio da tabela por um token da casa não é defeito: diga qual e por quê.

```scss
.appShell {
  --sb-width: 15rem;      // 240px; de 224 a 272px conforme o tamanho real dos rótulos
  --sb-pad: 0.5rem;       // 8px, respiro externo
  --sb-row: 2rem;         // 32px; 28px compacta, 40px espaçosa, 44px no toque
  --sb-column: 1.25rem;   // 20px, coluna do ícone; o ladrilho colorido ocupa ela toda
  --sb-icon: 1rem;        // 16px, desenho do ícone, centrado na coluna
  --sb-gap: 0.5rem;       // 8px, entre a coluna do ícone e o rótulo
  --sb-radius: 0.5rem;    // 8px, o mesmo em linha, botão e aba

  // Derivados: nunca escreva o número
  --sb-inset: calc((var(--sb-row) - var(--sb-column)) / 2);
  --sb-spine: calc(var(--sb-pad) + var(--sb-row) / 2);
  --sb-label-edge: calc(var(--sb-pad) + var(--sb-inset) + var(--sb-column) + var(--sb-gap));
  --sb-heading-edge: calc(var(--sb-pad) + (var(--sb-row) - var(--sb-icon)) / 2);
  --sb-step: calc(var(--sb-column) + var(--sb-gap));
  --sb-band: calc(var(--sb-row) + 2 * var(--sb-pad));
  --sb-section: calc(var(--sb-row) / 2);
  --sb-rail: calc(var(--sb-row) + 2 * var(--sb-pad));
}
```

| Medida | Conta | Linha 28 | Linha 32 | Linha 40 |
|---|---|---|---|---|
| Eixo dos ícones | `pad + row/2` | 22 | 24 | 28 |
| Borda dos rótulos | `pad + inset + column + gap` | 40 | 42 | 46 |
| Borda do título de seção | `pad + (row - icon)/2` | 14 | 16 | 20 |
| Eixo da direita (largura 240) | `largura - eixo` | 218 | 216 | 212 |
| Eixo dos ícones do 2º nível | `eixo + step` | 50 | 52 | 56 |
| Faixa do cabeçalho e trilho | `row + 2 * pad` | 44 | 48 | 56 |

## 4. As cinco regras de alinhamento

1. **Um eixo para todo ícone.** Marca, ícone, ladrilho e avatar do rodapé têm o centro em `--sb-spine`.
2. **Uma borda para todo rótulo.** Nome do espaço e itens de 1º nível começam em `--sb-label-edge`. O título da seção começa na borda esquerda do desenho do ícone (`--sb-heading-edge`), antes dos rótulos, e por isso se lê como abertura do grupo. A altura dele é a de uma linha.
3. **A direita espelha a esquerda.** Contagem, ponto, seta da seção, botões do cabeçalho e menu do usuário têm o centro em `largura - eixo`. Havendo mais de um botão, o último fica no eixo e os outros vão para a esquerda, um `--sb-row` cada. O que for mais largo que a coluna (etiqueta, ação) termina em `largura - pad - inset`; número dentro de cartão termina no recuo do cartão.
4. **Linhas se tocam; espaço agrupa.** Vão zero entre linhas irmãs, `--sb-section` entre grupos. Sem linha divisória entre itens nem entre seções.
5. **Uma faixa só no topo.** Cabeçalho da barra e barra superior da página têm a altura `--sb-band` e a mesma linha média. Sem barra superior, a referência é a primeira linha do título da página: meio da faixa = respiro de cima da página + metade da altura de linha do título.

**Por nível.** Cada nível da árvore desloca tudo em `--sb-step`: o ícone do filho cai embaixo do rótulo do pai, e a linha-guia desce exatamente no eixo do pai. Máximo de dois níveis; o terceiro vai para a página.

**Exceção.** O cartão do usuário com borda é um componente próprio: tem duas linhas e avatar maior que o ícone. Ele alinha pela caixa (bordas em `--sb-pad` dos dois lados) e não pela borda dos rótulos. Sem borda, o avatar volta a ter o centro no eixo.

## 5. Receitas

- **Linha de navegação:** altura `--sb-row`, recuo lateral `--sb-inset`, vão `--sb-gap`, raio `--sb-radius`, rótulo numa linha só com reticências e nome inteiro na dica. A coluna do ícone nunca encolhe. A linha inteira é o alvo do clique.
- **Item ativo:** fundo neutro um tom acima do fundo da barra, texto na cor forte, sem mudar o peso. Sem barra colorida na lateral, sem borda, sem cor da marca no fundo. Um ativo por vez; com o grupo fechado, o pai assume o destaque.
- **Cabeçalho:** marca ou ladrilho do espaço na coluna do ícone, nome em peso 600 e, se houver troca, seta dupla logo depois do nome. Os botões usam a mesma altura da linha.
- **Abas de modo:** duas, lado a lado, com a mesma altura da linha; a outra fica sem fundo. A aba só leva o fundo de ativo enquanto a página dela estiver aberta; com um item da navegação aberto, fica só com a cor forte, para não haver dois destaques. A segunda aba não segue o eixo.
- **Ação principal:** botão de largura cheia com contorno fino e fundo claro. Contorno de botão e de cartão é sombra interna (`box-shadow: inset 0 0 0 1px`), porque borda de verdade come o recuo e tira o ícone do eixo. Preenchido com a cor da marca só se a tela não tiver outro botão preenchido.
- **Título de seção:** 12px, peso 500, cor apagada, caixa normal. Se a seção fecha, o título inteiro é o botão e a seta fica logo depois do texto, para o eixo da direita ficar livre para a soma das contagens do grupo fechado. Igual em todas.
- **Árvore:** linha-guia de 1px na cor de borda, no eixo do pai, descendo reta e só fazendo a curva no último filho, até a linha dele. O pai é um botão que abre e fecha, com a seta no eixo da direita. O fundo do filho ativo começa depois da guia.
- **Migalhas junto:** a barra mostra as áreas e nunca é o único caminho de volta. Página do segundo nível em diante leva migalhas no conteúdo, com o mesmo nome e a mesma lista de telas da barra; o item marcado aqui é o primeiro nível de lá. Regras em `th-ui-telas/references/migalhas.md`.
- **Contagem:** algarismos tabulares, 12px, cor apagada, centrada no eixo da direita. Reserve o espaço dela para o rótulo cortar antes. Acima de 99, `99+`, também centrado no eixo.
- **Ladrilho colorido:** quadrado de `--sb-column` com raio de 6px, cor cheia e desenho branco. Só para coisas que a pessoa reconhece pela cor (ambientes, contas, projetos), nunca para itens de menu. Uma seção com ladrilho não mistura ícone de traço, salvo em linha de caminho ou de estado (ver todos, falha).
- **Cartão de situação:** título curto, um medidor (anel ou barra) e o número. Sem parágrafo. Borda fina, fundo claro, sem sombra forte. Fica solto no rodapé, nunca dentro de outra caixa.
- **Cartão do usuário:** com contorno, avatar de 28px, nome e uma segunda linha apagada (papel ou e-mail). Sem contorno, avatar de 24px e só o nome, com o avatar no eixo. Menu à direita nos dois, e a peça inteira abre o menu.
- **Menu do usuário enxuto:** é um atalho, não a casa das preferências. Leva no máximo seis ações em até dois grupos: quem está conectado (nome ou e-mail, sem clique), um item **Configurações** que abre uma página própria, ajuda e as rotas de apoio que se usam toda semana, e **Sair** por último. Tudo o que é preferência ou conta (nome, foto, tema, sons, chaves de acesso, atalhos, idioma, notificações, rever boas-vindas) mora na página de Configurações, em seções com título, e não no menu. Um seletor com três ou mais opções (tema, idioma) nunca se abre como lista dentro do menu. Ao criar uma preferência nova, ela nasce na página de Configurações; se o menu passar de seis ações, o que sobrar vai para lá no mesmo trabalho. Não repita no menu o que já está nos links de apoio do rodapé.
- **Trilho duplo:** só quando o produto tem áreas com navegação própria. O trilho estreito (`--sb-rail`) troca de área e tem só ícones com dica; o painel ao lado mostra a navegação da área escolhida. O trilho fica um tom mais escuro que o painel. As medidas do painel contam da borda esquerda dele, e o título do painel começa em `--sb-heading-edge`.
- **Rolagem:** só a navegação rola; cabeçalho e rodapé ficam parados. Um esmaecer curto aparece na borda onde há mais conteúdo, e some quando não há rolagem: faça com `container-type: scroll-state` e `@container scroll-state(scrollable: top)`, não com animação de rolagem sobre `mask-image`, que guarda o último valor quando um grupo fecha e a barra deixa de rolar. `overflow-x: clip` na área que rola e nunca `overflow: hidden` na raiz, que corta anel de foco e dica. Dicas e menus saem por portal. Na navegação, esconda a barra de rolagem (`scrollbar-width: none`): ela ocuparia espaço e tiraria a direita do eixo, e o esmaecer já avisa que há mais. É a exceção à barra fina da `th-ui-telas`.

### Cor, traço e letra

- Barra um tom distante do fundo da página (mais clara ou mais escura) ou mesma cor com borda de 1px: um dos dois, nunca ambos.
- Três tons de texto: forte (ativo e nome), normal (itens), apagado (títulos, contagem, apoio). O apagado passa em contraste 4,5:1 nos dois temas.
- Ícones de um único conjunto e estilo, com traço de 1,25px na tela, igual em ícone e ladrilho (`vector-effect: non-scaling-stroke`). O ativo pode trocar para a versão preenchida, se a licença do conjunto tiver.
- Rótulo de 13 a 14px. No máximo três tamanhos e dois pesos na barra: 500 em tudo e 600 só no nome do espaço e da pessoa. Confira se o projeto carrega o peso 500 da fonte; se não, acrescente-o no carregamento, sem trocar de família.
- Tema escuro tem tons próprios: o ativo clareia em vez de escurecer.

## 6. Estados e movimento

- Passar o mouse muda só a cor do fundo e do texto. Nada cresce, desliza ou ganha sombra, e o estilo fica dentro de `@media (hover: hover)`.
- Estado ligado e normal não aparece. Conexão ao vivo, sincronizado, salvo: só a queda ou a falha ganham sinal, na linha da pessoa ou no ícone.
- Ação da linha (fixar, mais opções) aparece no hover e no foco, no lugar da contagem, sem mudar a largura. No toque, tem outro caminho.
- Seção abre em 200ms e fecha em 150ms, altura com opacidade, pelo primitivo de recolher do projeto; a seta gira junto.
- **Carregando:** esqueleto com a mesma altura de linha e a mesma coluna de ícone, só no que vem do servidor. Os itens fixos já nascem prontos.
- **Falha:** uma linha na própria seção, com a causa e a ação de tentar de novo. A barra continua navegável.
- **Muitos itens:** mostre os recentes e um caminho para a lista completa. Não empilhe dezenas de linhas.
- Contagem que muda não recria a linha. Seções abertas, posição da rolagem e estado recolhido sobrevivem à navegação e à recarga, sem a barra piscar no primeiro desenho.
- `prefers-reduced-motion`: sem transição, e o estado muda na hora.

## 7. Acesso

- `nav` com nome acessível; as seções são listas, e o título dá nome à lista dele.
- Item atual com `aria-current="page"`. Seção que fecha é botão com `aria-expanded` e `aria-controls`.
- Ordem do teclado igual à ordem visual, com anel de foco inteiro e visível em toda linha e botão, desenhado para dentro (`outline-offset: -2px`), porque as linhas se tocam.
- Ponto e etiqueta têm texto para leitor de tela. Cor nunca é o único sinal.
- Alvo de 44px no toque: no celular use `--sb-row: 2.75rem`, e a geometria acompanha.

## 8. Conferência

Meça com `getBoundingClientRect`, não no olho. Tolerância de 0,5px, nas linhas de 28, 32 e 40px.

- [ ] Todo ícone, marca e ladrilho do 1º nível tem o centro no eixo; o 2º nível, em `eixo + step`.
- [ ] Todo rótulo do 1º nível começa na mesma borda; nome longo corta antes da contagem.
- [ ] Tudo o que fica à direita tem o centro em `largura - eixo`.
- [ ] Vão zero entre irmãs; a linha média do cabeçalho é a da barra superior.
- [ ] Trocar só `--sb-row` mantém tudo acima sem nenhum ajuste à mão.
- [ ] O papel com mais acesso vê no máximo 6 itens sem título, todo o resto está em grupo por assunto, e a barra dele cabe sem rolar em 900px de altura no estado inicial.
- [ ] Grupos conferidos com o papel que vê mais e com o que vê menos: nenhum vazio, nenhum título sobre um item só.
- [ ] Grupo fechado mostra o destaque da página aberta e a soma do que espera; o último grupo, aberto com a barra cheia, fica inteiro à vista.
- [ ] Um item ativo, no máximo um sinal por linha, nenhuma seção vazia, nada repetido.
- [ ] Tema claro e escuro, lista cheia, nome enorme, carregando, falha e celular capturados e olhados.
- [ ] Só a navegação rola; anel de foco, dica e menu não são cortados.
- [ ] Passa na lista de `references/recolher.md`, se recolhe.
- [ ] Passa na auditoria de poluição visual da `th-ui-telas`.
