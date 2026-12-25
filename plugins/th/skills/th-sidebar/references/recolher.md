# Recolher para trilho e gaveta no celular

**Só a largura muda.** Ao recolher, nenhum ícone sai do eixo e nenhuma linha sobe ou desce.

## Geometria recolhida

- Largura final `--sb-rail` (`row + 2 * pad`): 44, 48 ou 56px para linhas de 28, 32 e 40px.
- A linha tem `width: 100%` e encolhe junto: termina como um quadrado de lado `--sb-row`, com o ícone no centro. Nunca dê largura fixa à linha.
- O eixo é o mesmo aberto e recolhido, porque depende só de `pad` e `row`.
- O botão de recolher fica preso à borda direita do cabeçalho e viaja com a largura até parar no eixo. Com `margin-left: auto` ou recentralizando por flex, ele para fora do eixo ou pula no fim.

```scss
.sidebar {
  width: var(--sb-width);
  transition: width var(--duration-base) var(--ease-out);

  &[data-collapsed] { width: var(--sb-rail); }
}

.header { position: relative; height: var(--sb-band); }

.toggle {
  position: absolute;
  top: var(--sb-pad);
  left: calc(100% - var(--sb-pad) - var(--sb-row));
  width: var(--sb-row);
  height: var(--sb-row);
}

.row { width: 100%; overflow: hidden; white-space: nowrap; }

.label {
  opacity: 1;
  visibility: visible;
  transition:
    opacity var(--duration-fast) var(--ease-out),
    visibility var(--duration-fast);
}

.sidebar[data-collapsed] .label { opacity: 0; visibility: hidden; }

// Até o primeiro desenho e ao cruzar o ponto de celular
.sidebar[data-static],
.sidebar[data-static] * { transition: none; }
```

`visibility` espera a opacidade terminar, tira o rótulo do teclado e do leitor de tela e não anima quando a página carrega. A duração das duas é a mesma, senão o efeito é cortado.

Só use `display: none` se o rótulo precisar sair do layout. Aí `display` pede `allow-discrete` na transição (sem ele, o rótulo some no primeiro quadro) e `@starting-style` para a volta, que também dispara na carga da página: ligue-o só depois do primeiro desenho. Nos dois casos o elemento continua no DOM; não desmonte o rótulo pelo framework.

## O que acontece com cada parte

| Parte | Recolhida |
|---|---|
| Rótulo | Esmaece no lugar, cortado pela largura; nunca quebra linha nem desliza |
| Título de seção | Só o texto some; a altura fica, senão as linhas pulam para cima |
| Seção fechada | Três pontos no eixo, que abrem um menu ao lado com os itens |
| Contagem que pede ação | Vira um ponto no canto superior direito do ícone |
| Ponto de atenção | Vai para o canto do ícone |
| Contagem que só informa, etiqueta | Some |
| Filhos da árvore | Recolhem junto; o ícone do pai abre um menu ao lado com os filhos, e o pai assume o ativo e o ponto deles, também no nome acessível |
| Marca | Esmaece e é cortada pela largura, nunca encolhida (`flex: none`), porque o botão de recolher termina onde ela estava; sai da ordem do teclado (`inert`) |
| Outros botões do cabeçalho | Somem; a busca continua pelo atalho |
| Abas de modo | A do modo atual vira um quadrado no eixo e abre um menu com os modos; a outra encolhe até sumir. Tirar as duas faria a navegação subir |
| Ação principal | Vira botão quadrado só com o ícone |
| Cartão de situação | Vira só o medidor, no eixo, com o número na dica; medidor em barra some |
| Ponto de sinal no ícone | Anel na cor do fundo da linha, não da barra, para não sumir sobre o item ativo |
| Cartão do usuário | O link fica por cima do cartão inteiro e fora do texto que some, senão o anel de foco e a dica somem com a barra recolhida. Perde a borda e fica só o avatar, no eixo. É a única peça que pode andar na horizontal, até 8px, junto com a largura |

Quando a altura de um bloco precisa mudar (árvore, cartões), a mudança acontece no rodapé ou abaixo dos itens que ficam. Grupo com árvore aberta recolhe os filhos com a mesma duração da largura, e é a única situação em que linhas abaixo se movem.

## Movimento

- Largura em 200ms com curva de saída forte, `cubic-bezier(0.23, 1, 0.32, 1)`: no primeiro quadro (16ms) já andou ao menos 20%. Curva que começa devagar parece atraso no clique.
- Ao fechar, o rótulo termina de sumir em 150ms, antes da largura. Ao abrir, os dois começam juntos.
- Durante o movimento, troque as reticências por corte simples (`text-overflow: clip`); elas piscam a cada quadro e voltam quando a largura assenta.
- Página pesada ao lado, que engasga com a mudança de largura: deixe a barra por cima e anime `transform`, e acerte o espaço da página uma vez só no fim.
- `prefers-reduced-motion`: `transition: none` na largura, no rótulo e nas seções.

## Estado

- Lembre a escolha por pessoa e aplique antes do primeiro desenho (cookie lido no servidor). Barra que nasce aberta e fecha sozinha é defeito.
- Atalho de teclado para alternar, mostrado na dica do botão, sem disparar enquanto a pessoa digita.
- Largura média de tela nasce recolhida. Aberta nessa faixa, ela fica por cima da página, que não se mexe, e fecha com Esc, com clique fora, ao trocar de página e quando o foco sai dela. Essa abertura não é lembrada.
- Abaixo do ponto de celular, vira gaveta, ou a barra inferior que o produto já tiver.

## Acesso no trilho

- O botão tem `aria-expanded`, `aria-controls` e nome que muda com o estado.
- Rótulo escondido não dá nome a ninguém: cada linha leva `aria-label`.
- Dica própria ao lado do ícone, no hover e no foco, por portal, depois de um atraso curto. O atributo `title` sozinho não aparece para quem usa teclado.
- O ponto de contagem entra no nome acessível da linha, com a quantidade.

## Gaveta no celular

- Mesma barra, mesma ordem, linha de 44px. Nunca uma segunda árvore de componentes.
- Entra por `transform`, com fundo escurecido; a página atrás não rola.
- É um diálogo: prende o foco, fecha com Esc, com toque fora e ao navegar, e devolve o foco ao botão que abriu. Todo menu ao lado do trilho devolve o foco do mesmo jeito.
- Fica visível no mesmo quadro em que abre, senão o foco não entra nela.
- Largura de até 85% da tela, com um pedaço da página à mostra. Respeita as áreas seguras do aparelho no topo e no rodapé.

## Conferência

- [ ] Largura recolhida igual a `row + 2 * pad`, e linhas quadradas com o ícone no centro.
- [ ] Amostrando quadro a quadro, o centro X de cada ícone não varia mais que 0,5px e o topo de cada linha fixa não varia.
- [ ] O botão de recolher termina no eixo.
- [ ] No primeiro quadro a largura andou ao menos 20%; os rótulos somem até 150ms, sem quebrar linha.
- [ ] Contagem que pede ação virou ponto; dica e anel de foco aparecem inteiros.
- [ ] Teclado: toda linha do trilho tem nome e foco visível.
- [ ] Recarregar recolhida nasce recolhida, sem piscar.
- [ ] Cruzar o ponto de celular não anima a largura.
- [ ] Movimento reduzido: muda num quadro só.
