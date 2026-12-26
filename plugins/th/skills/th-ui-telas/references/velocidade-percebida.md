# Velocidade percebida: responder na hora, reservar espaço, nunca piscar o carregamento

Leia ao criar ou revisar carregamento (esqueleto, spinner, barra de progresso), mudança otimista, pré-busca, imagem, fonte ou qualquer coisa que chega depois do primeiro desenho. O estado de carregamento do botão está em `estados-e-teclado.md`; a estabilidade de tela que atualiza sozinha, em `estabilidade-de-renderizacao.md`; a passagem entre páginas, em `movimento-e-transicoes.md`; o rascunho e o envio que espera a conexão, em `rascunhos.md`.

Esperar parece curto quando a ação responde na hora, o que já está na tela fica até o substituto estar pronto, todo espaço do que vai chegar já está reservado e nenhum estado de carregamento aparece por menos tempo do que leva para ser visto.

## Quanto esperar, o que mostrar

Classifique cada espera do produto pela duração habitual numa rede lenta, e mostre exatamente isto:

| Espera | O que mostrar |
|---|---|
| Menos de 100 ms | O resultado, sem indicador nenhum. Todo toque, tecla e alternância responde dentro disso, mesmo quando o trabalho por trás demora mais: é o território da mudança otimista. |
| 100 ms a 1 s | O conteúdo atual fica. O controle ou a região vai a `aria-busy` na hora, cliques repetidos são ignorados e o layout não muda. **Nenhum spinner de região ou de página antes de 300 ms.** Troca de rota mantém a página antiga e só a esmaece depois de 300 ms. |
| 1 a 10 s | Primeira carga: esqueleto no layout final. Atualização ou ação: spinner no lugar que carrega, depois de 300 ms e por no mínimo 500 ms. Trabalho de tamanho conhecido: linha de progresso. |
| Mais de 10 s | Progresso determinado dizendo o que acontece e quanto falta, com a tela usável, um cancelar, e o trabalho seguindo se a pessoa sair, com aviso ao terminar. |

Meça a espera na rede lenta do DevTools (Slow 4G), nunca no Wi-Fi do escritório.

## Esqueleto

- **É o layout final sem os dados.** O melhor esqueleto é o próprio componente renderizado com um `loading`: mesmo contêiner, padding, gap e grade, trocando só o conteúdo por `Skeleton`. Componente de esqueleto separado só quando isso é impossível, e então copia as classes de layout em vez de aproximar.
- **Uma barra por linha de texto, na altura da linha:** uma caixa de `1lh` com a barra visível centrada nela (~`0.6em`, totalmente arredondada, sem margem, que colapsaria para fora da caixa), para o esqueleto ter a altura do texto ao pixel. Título tem barra mais curta; texto com limite de duas linhas tem duas barras, a segunda com ~60% da largura. Avatar é círculo no tamanho final, imagem e vídeo ocupam o `aspect-ratio`, ícone é quadrado.
- **Mesma quantidade de itens:** as linhas de uma primeira página, ou a última contagem vista (do cache). Um bloco cinza único no lugar de uma lista promete um salto.
- **Um esqueleto só por área, do começo ao fim.** O da rota, o da seção e o do componente não se seguem um ao outro com formas diferentes. A tela vazia só aparece depois que a resposta chega e diz que não há nada; nunca enquanto carrega.
- **Conteúdo de altura variável** (um comentário) reserva o caso comum, duas linhas, e o que passar cresce abaixo da dobra ou é truncado.
- **Só para a primeira carga que passa de ~300 ms.** Em revisita ou atualização, mostre o dado antigo (`placeholderData: keepPreviousData` ou o valor em cache), com uma dica discreta de "atualizando" só quando importa. Nunca esqueleto sobre dado em cache. Carga mais rápida que isso não renderiza nada a mais.
- **Brilho discreto ou nenhum:** no máximo uma varredura suave e **sincronizada** (a mesma para todas as barras, `background-attachment: fixed`), banda só ~30% mais clara, um ciclo a cada 1,6 s ou mais, ou um pulso lento de opacidade. Sem faixa brilhante, sem faíscas por barra. Para tudo no instante em que o conteúdo chega; com `prefers-reduced-motion`, fica parado.
- **O conteúdo ocupa o lugar do esqueleto no mesmo quadro** (os dois na mesma célula de grid, o esqueleto sai quando o dado entra). Nada desliza, escala nem entra como item novo: é a mesma tela ficando completa (`estabilidade-de-renderizacao.md`, regra 2).
- **Esqueleto é `aria-hidden`;** a região que carrega leva `aria-busy="true"` até terminar.
- **Next.js:** `loading.tsx` renderiza o esqueleto da página no layout real, nunca um spinner centralizado nem `null`; um `Suspense` por seção que faz sentido (não por card: dez cards aparecendo um a um é pior que uma seção aparecendo inteira), na ordem do que a pessoa lê primeiro; a parte que costuma resolver no primeiro envio não precisa de fallback. O casco (cabeçalho, navegação, layout) sai primeiro e as seções lentas entram em encaixes que já têm o tamanho. Esqueleto e caixas reservadas estão no HTML do servidor, nunca acrescentados depois da hidratação.

## Reservar espaço: nenhum salto de layout (CLS)

Tudo que chega depois ganha a caixa antes de chegar:

- **Imagem e vídeo:** `width` e `height` com o tamanho real (com `width: 100%; height: auto` no CSS para continuar fluido) ou `aspect-ratio` no elemento ou no quadro. Imagem enviada por usuário guarda largura e altura no cadastro e serve junto da URL; sem elas, um quadro com `aspect-ratio` fixo e `object-fit: cover`. No `next/image`, o `fill` pede um pai com tamanho.
- **Embed, mapa, iframe, anúncio:** encaixe com `min-height` ou `aspect-ratio` desde o primeiro desenho. Aviso decidido tarde sobrepõe (posição fixa ou toast) em vez de empurrar a página.
- **Fonte:** `next/font` (ou `font-display: swap` com `size-adjust`, `ascent-override` e `descent-override` na fonte de reserva, para a troca não mover nenhuma linha); pré-carregue só as duas usadas acima da dobra.
- **Abaixo da dobra:** `content-visibility: auto` sempre com `contain-intrinsic-size: auto <estimativa>`.
- **Barra de rolagem:** `scrollbar-gutter: stable` no que rola, senão o conteúdo anda para o lado quando a página passa a rolar.
- **Altura que muda no lugar** (erro de campo, aviso de salvo, contador): linha reservada ou sobreposição. Número que muda de largura usa `tabular-nums` e largura mínima.
- **Rolagem infinita:** um sentinela com altura reservada no fim; itens novos e seus esqueletos entram abaixo da janela, nunca acima.
- **Estado de carregamento e de erro não trocam o layout do conteúdo** (`estabilidade-de-renderizacao.md`, regra 8).

## Spinner de região e de página

- **Nunca pisca:** atraso de 300 ms e mínimo de 500 ms depois de visível. Se o trabalho acaba dentro do atraso, nada apareceu; se acaba logo depois, o resultado espera o spinner completar 500 ms. Implemente com um flag derivado do estado de carregamento (`isFetching`, `isPending`) e dois temporizadores, num hook só do projeto.
- **No lugar que carrega** (painel, linha), nunca uma camada sobre a página para uma carga parcial, e nunca no lugar do conteúdo numa atualização: o conteúdo velho fica e o spinner vai ao lado.
- **Um spinner só, fino e calmo,** do tamanho da fonte (`1em`) na cor do texto; entra com fade de 150 a 200 ms. Com `prefers-reduced-motion`, para de girar e pulsa em opacidade.
- **Fala o que carrega, uma vez:** `role="status"` com o rótulo do que carrega, só depois de visível. Espera de menos de 1 s não anuncia nada.

## Mudança otimista

É a regra "quem faz não espera" aplicada: a mudança aparece no gesto, antes da resposta, e se desfaz com aviso se for recusada.

- **Quando:** o servidor aceita quase sempre e a mudança se reverte (marcar, renomear, reordenar, alternar, mudar situação, enviar mensagem, rascunho). **Nunca** para pagamento, exclusão irreversível (faça de verdade e ofereça desfazer) nem para o que o servidor calcula (preço, vaga, total derivado): o valor calculado entra quando a resposta ou o evento chega, e a região fica `aria-busy` até lá.
- **Aplique no mesmo quadro do gesto,** sem spinner e sem mexer em mais nada na tela. Onde a diferença importa (mensagem enviada), marque o pendente com discrição (um relógio que vira check) e mantenha o item legível e usável.
- **Com TanStack Query:** `onMutate` cancela as consultas da chave (`cancelQueries`), guarda o valor anterior e escreve o novo no cache; `onError` devolve o anterior; `onSettled` invalida a chave (ou deixa o evento ao vivo acertar). Para estado local de um formulário, `useOptimistic`.
- **O último gesto vence.** Tenha uma chave por entidade: um toque seguido de outro (ou de desfazer) em que o primeiro pedido falha depois do segundo ter dado certo não reverte nada. Antes de restaurar, confira se o valor atual ainda é o do gesto que falhou (versão ou contador do pedido).
- **Reconcilie em silêncio.** Quando a resposta ou o evento traz o valor real (o registro inteiro, com a versão), ele substitui o otimista sem animação, e só se diferir a tela se acerta. O evento ao vivo do próprio gesto que chega antes da resposta não duplica o item (id idempotente).
- **Falha:** restaura o valor anterior, avisa uma vez, em região polida e em toast, o que falhou e o que fazer (não "algo deu errado"), sem tremer, sem clarão vermelho, sem modal, e nunca em silêncio. O que a pessoa digitou não se perde (`rascunhos.md`). Sem conexão não é otimismo: o envio espera e não duplica.

## Pré-busca por intenção

- **Comece a buscar quando a pessoa mostra intenção:** passar o mouse por ~65 ms, receber foco ou `pointerdown` num link. No Next, `<Link>` já pré-busca a rota dos links visíveis em produção; para dado, chame `queryClient.prefetchQuery` com a **mesma** `queryKey` e função da tela, e um `staleTime` maior que zero (senão a pré-busca é descartada e refeita ao abrir).
- **Nunca** durante rolagem por toque, com `navigator.connection.saveData`, nem para o que tem efeito (só GET sem efeito colateral). A pré-busca obedece às mesmas permissões da busca normal: o que a pessoa não pode ver não é buscado.
- Página estática no Chromium pode usar Speculation Rules: `<script type="speculationrules">{"prefetch":[{"where":{"href_matches":"/*"},"eagerness":"moderate"}]}</script>`.
- **Imagem:** `loading="lazy"` abaixo da dobra; a maior imagem acima da dobra (a do LCP) nunca é lazy e leva `fetchpriority="high"`; `decoding="async"` em todas. Marcador borrado (`placeholder="blur"` do `next/image`) é válido, sem efeito de "entrar em foco".
- Voltar rápido: nenhum tratador de `unload` na página, para ela poder entrar no cache de voltar e avançar.

## Progresso de ação longa

- **Nunca recua e nunca anda em degraus.** Valor real só sobe; valor menor que o exibido é ignorado. Sem notícia por ~0,8 s, a barra pode andar devagar até no máximo 90% e parar ali (ou ficar indeterminada), nunca chegar a 100% nem declarar concluído antes do fim. Texto de porcentagem só quando o número é real; nada parado em 99%.
- **Uma linha para o trabalho todo,** com faixas fixas por fase (envio 0 a 70%, processamento 70 a 95%, finalização 95 a 100%), sem zerar a cada fase. Upload mede por `XMLHttpRequest.upload.onprogress` ou por stream (o `fetch` comum não dá progresso de envio).
- **Termina à vista:** vai a 100%, segura ~200 ms, e some sem deixar buraco nem puxar o que está embaixo (o espaço fica reservado). Barra que some em 80% parece falha.
- **Trabalho longo no servidor informa por evento ao vivo,** nunca por botão de atualizar nem por polling que a pessoa vê; ao voltar a conexão, a tela se acerta sozinha.
- **Barra de rota** (linha fina no topo da página) só depois de 300 ms.
- **Acessibilidade:** `role="progressbar"` com nome e `aria-valuemin`, `aria-valuemax` e `aria-valuenow` mantido em dia; marcos ("concluído") em região polida, nunca cada percentual; `aria-busy` na região.

## Trocar de rota

Navegação é transição, não demolição: a página antiga fica até a nova estar pronta. O App Router já faz isso; o trabalho é não desfazer. Sem spinner solitário em `loading.tsx` nem `fallback={null}` em volta da página. O estado pendente (`useLinkStatus`, `isPending` de `useTransition`) passa pelo mesmo atraso de 300 ms: depois dele, esmaece a página antiga a ~60% de opacidade, põe `aria-busy` e acende a barra de rota. Rota que falha mantém a página antiga e mostra o erro nela, não em tela em branco. Foco e rolagem na chegada: `estados-e-teclado.md` e `movimento-e-transicoes.md`.

## O que medir

Medição se faz no app, durante o trabalho; não vira teste automatizado (latência e tempo não são regra de negócio).

- **Metas:** CLS até 0,1 (alvo 0 nas nossas telas), LCP até 2,5 s e INP até 200 ms, em celular com Slow 4G e CPU 4× mais lenta (DevTools, Performance, ou Lighthouse em modo móvel). Cada elemento que se moveu é corrigido ou explicado.
- **CLS pelo console:**

```js
let total = 0;
new PerformanceObserver((list) => {
  for (const entry of list.getEntries()) if (!entry.hadRecentInput) total += entry.value;
  console.log("CLS", total.toFixed(3), list.getEntries().flatMap((e) => e.sources.map((s) => s.node)));
}).observe({ type: "layout-shift", buffered: true });
```

- **O CLS só conta movimento dentro da janela:** esqueleto de altura errada abaixo da dobra pontua 0 e pula ao rolar. Compare `getBoundingClientRect().height` do esqueleto e do conteúdo carregado em largura de desktop e de celular: têm de ser iguais. Ou capture carregando e carregado na mesma rolagem e sobreponha (mistura de diferença): barras sobre as linhas, círculos sobre avatares, caixas sobre imagens, e nada abaixo do componente se move.
- **Simule a latência:** 50 ms (nenhum spinner, esqueleto ou esmaecimento aparece), 400 ms (o spinner fica visível por no mínimo 500 ms e nada pisca), 3 s (o esqueleto resolve sem um pixel de movimento). No DevTools ou com um atraso na camada de dados.
- **Falhe de propósito:** o endpoint devolve 500. O valor volta ao anterior, o aviso sai uma vez e um segundo gesto rápido não é desfeito pela falha do primeiro.
- **Elementos substituídos por segundo igual a zero** no que não mudou durante as atualizações (`estabilidade-de-renderizacao.md`).
- Emule `prefers-reduced-motion`: os tempos (atraso, mínimo, "pronto antes de trocar") continuam e só o movimento some. Diga o que não foi conferido (celular real, Safari, leitor de tela).
- **Revisão:** imagem ou embed sem caixa reservada, spinner que aparece no instante do pedido, tela em branco ou spinner de página inteira numa carga, esqueleto de forma diferente do conteúdo e mudança otimista sem desfazer são **should-fix**; salto de layout visível no primeiro uso e falha silenciosa de gesto otimista são **must-fix**.
