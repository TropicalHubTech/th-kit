## Transições suaves em tudo

Dá um ar de acabamento: nada na tela troca de estado "no seco". Vale para todo projeto com tela, **inclusive landing page e site institucional** (não só app), e o designer recebe esta seção no briefing.

- **`transition` em SCSS, sempre que possível.** Todo elemento que muda de estado (`:hover`, `:focus-visible`, `:active`, `[data-*]`, aberto/fechado, selecionado, ativo) tem `transition` declarada no módulo do componente: botão, link, card, tag, item de menu, ícone, campo, linha de lista, acordeão, aba. Preferência por CSS puro; JS só quando CSS não alcança (ex.: revelar ao rolar).
- **Tokens, não números soltos:** `--duration-fast` (~150 ms), `--duration-base` (~200 ms), `--duration-slow` (~350 a 500 ms, só para entrada de seção e arte), e curvas `--ease-out` (padrão) e `--ease-in-out` (movimento longo). Nunca `0.3s ease` solto em cada componente.
- **Nunca `transition: all`.** Liste as propriedades (`color, background-color, border-color, box-shadow, opacity, transform`). Anime só o que é barato: `opacity` e `transform` primeiro; evite animar `width`, `height`, `top`, `left` e `margin` (use `transform` ou `grid-template-rows` quando for abrir/fechar).
- **Feedback de interação:** hover com mudança sutil (cor, elevação de 1 a 2 px, sublinhado que desliza), `:active` com leve afundar (`scale(.98)`), foco com anel que aparece suave. Hover sempre dentro de `@media (hover: hover)`.
- **Entrada:** conteúdo que aparece (seções ao rolar, resultado, modal, toast, erro de campo) entra com fade + deslocamento curto (8 a 16 px), em cascata curta (atraso de 40 a 80 ms entre irmãos, no máximo uns 6). Revelar ao rolar usa `IntersectionObserver` (uma vez só, sem biblioteca) e **começa visível se o JS falhar** (o estado oculto só vale com a classe de JS ativa, para não esconder conteúdo sem script).
- **Sem salto de layout:** a animação não pode empurrar nem redimensionar o resto da página; reserve o espaço.
- **`prefers-reduced-motion: reduce`:** transições caem para ~0 e deslocamentos somem (fica só o fade, ou nada); arte animada para. Um bloco único no CSS global cobre isso, e o componente não precisa repetir.
- **Medida certa:** 150 a 250 ms nas microinterações. Nada de animação decorativa que dure mais que ~600 ms nem que loope sem parar sobre o texto; arte de fundo pode ser contínua e lenta, mas só nas bordas e com reduced-motion respeitado.
- **Revisão (PR, designer):** elemento interativo sem `transition`, `transition: all` e duração solta sem token são **should-fix**; animação sem `prefers-reduced-motion` é **must-fix**. Conferir com captura de estado (antes/depois do hover) e vídeo curto ou GIF quando o movimento for o ponto.

## Movimento que convence: duração, curva, peso e interrupção

Animação brusca ou lenta passa por defeito. Os números abaixo valem para tela de app e para site.

- **Duração pelo tamanho e pela distância do movimento:**
  - toque, interruptor e marcar: 100 a 150 ms;
  - dica, menu e lista que abre: 150 a 250 ms;
  - diálogo e painel: 200 a 350 ms;
  - peça grande ou movimento longo: 400 a 500 ms.
  
  Acima de 500 ms vira espera. Gesto que a pessoa repete muito fica abaixo de 200 a 300 ms. Uma peça única que se vê uma vez (boas-vindas, conclusão de algo grande) pode chegar perto de 1 s, e só ela. Escolha o menor tempo que não pareça brusco.
- **Sair é mais curto que entrar,** algo entre 65 e 85% da entrada.
- **Curva por intenção, sempre por token:**
  - o que entra desacelera (`cubic-bezier(0, 0, 0.2, 1)`, ou `(0.05, 0.7, 0.1, 1)` para entrada marcante);
  - o que sai da tela acelera (`cubic-bezier(0.4, 0, 1, 1)`);
  - o que se move dentro da tela usa `cubic-bezier(0.2, 0, 0, 1)`;
  - painel que desliza pode usar `cubic-bezier(0.32, 0.72, 0, 1)`.
  
  `linear` só para o que segue o relógio (progresso, contagem).
- **Brusco e lento, verificáveis.**
  - Brusco: curso grande em menos de 200 ms, ou um fim que corta com a peça ainda em velocidade.
  - Lento: a pessoa espera o movimento para continuar, ou um gesto frequente passa de 300 ms.
  - O primeiro sinal de movimento aparece em até 100 ms depois do clique.
- **Escala nunca parte de zero.** A peça entra de 0,9 a 0,97 com opacidade, e o botão apertado vai a 0,97. O que nasce de um gatilho cresce a partir dele (`transform-origin` no gatilho), não do centro.
- **Encene uma coisa só:** o elemento principal se move e os secundários seguem com pequeno atraso. Se tudo se mexe junto, nada se destaca.
- **Defasagem de 30 a 80 ms por peça, com o total abaixo de 500 a 700 ms.** Em lista longa, só as primeiras peças entram em cascata, e a interação nunca fica bloqueada durante ela.
- **Objeto físico** (porta, gaveta, folha, cartão que vira) se move como o objeto real:
  - gira no eixo dele (dobradiça, borda) e fica sempre dentro da moldura: em nenhum quadro passa por cima do batente nem sai do contorno;
  - pode ter uma antecipação pequena antes de partir;
  - assenta no fim em vez de parar seco, e passa do ponto em proporção ao peso (porta pesada, no máximo 5 a 10% do curso);
  - o que depende dele espera ou entra em defasagem, nunca por cima.
- **Perspectiva não funciona em filho de SVG** no Chromium nem no WebKit: `rotateY` ali vira só um achatamento. Giro em 3D se faz com a peça em HTML (contêiner com `perspective` e `transform-origin` no eixo, sem `opacity`, `filter` nem `overflow` que achatem o 3D no caminho) ou, dentro do SVG, com `scaleX` e `skew` sobre `transform-box: fill-box`, recortado por `clipPath`. O que gira para longe de quem olha encolhe e fica atrás da moldura; o que gira na direção de quem olha cresce e a cobre.
- **Desenho que se traça** (SVG): `pathLength="1"` e `stroke-dashoffset` de 1 a 0. A estrutura vem primeiro e o detalhe depois, a duração acompanha o comprimento do traço (velocidade parecida entre traços) e a peça de cor entra por último.
- **Interrompível:** clicar de novo, voltar ou fechar no meio continua ou reverte do ponto em que a peça está, nunca recomeça nem salta. Em CSS, `transition` (que redireciona) em vez de `@keyframes`. Em WAAPI, `reverse()` e `updatePlaybackRate()`. Para manter o estado final, `commitStyles()` e depois `cancel()` (ou o estado final no CSS), nunca `fill: forwards` preso.
- **Não anime:** ação disparada pelo teclado, gesto de altíssima frequência (menu de comandos, menu de contexto) e troca de tema.
- **Desempenho:** só `transform` e `opacity` (troque deslocamento de layout por `translate`, ou use FLIP). `will-change` só na peça que vai animar, ligado pouco antes e tirado depois. Animação contínua fora da tela fica pausada.
- **Movimento reduzido também em JS:** a regra global de CSS não alcança WAAPI nem animação por script. Leia `matchMedia('(prefers-reduced-motion: reduce)')`, ouça a mudança e troque giro, deslocamento e escala por um esmaecer de 150 a 200 ms ou pelo estado final. O que a animação faria (navegar, revelar) continua acontecendo.

## Superfície que abre do gatilho

- **Origem:** menu, popover, dica, seletor e diálogo nascem do gatilho e voltam a ele, movendo só `transform`, `opacity` e `clip-path`. `transform-origin` é o centro do gatilho preso à caixa da superfície, medido depois de posicionar (abriu para cima, a origem inverte); sem gatilho, o centro; folha entra pela borda em que está presa.
- **Tempos:** menu, popover e seletor, 200 ms de .96 a 1 e saída em 140 ms; dica de .98, 140 e 100 ms. Card ou imagem que abre em detalhe: `clamp(240, 160 + 7·√d, 520)` ms, com `d` o deslocamento do centro mais metade da variação de largura e altura (px); fechar leva 70%.
- **Opacidade na frente:** menu opaco aos 60% do movimento, diálogo aos 25%; o fundo só faz fade; desfoque só de 4 px, no crossfade do card que sai.
- **Texto nunca estica:** escala uniforme mais `clip-path: inset()`; `scale(x, y)` não uniforme em contêiner com texto é defeito. O recorte come sombra de fora (borda por `box-shadow: inset`) e `overflow: hidden` no pai corta a peça: camada de topo (`dialog`, `[popover]`) ou portal.
- **Fechar mede o gatilho de novo** (sumiu ou saiu da tela: encolhe a .96 e some no lugar). Abrir e fechar no meio partem de onde a peça está, e a volta dura em proporção ao que andou (mínimo 20%). Uma por vez: Escape e clique fora fecham só a de cima.
- **Foco** entra no começo da entrada (`preventScroll`) e volta ao gatilho ao fechar (guarde o elemento: no Safari o botão clicado não recebe foco). Modal é `dialog` com `showModal()`; fechado é `hidden` ou `inert`; nunca monte com `&&`, que corta a saída.

## Sem corte seco: transições naturais entre blocos e artes

Arte que termina numa linha reta faz a seção seguinte "começar do nada". Nenhuma arte, imagem, gradiente, textura ou fundo pode terminar numa quina dura dentro da página.
- **Borda de arte que fica solta no fundo** (hero, faixas, ilustração, grão, sombra) some com **fade**: `mask-image` com `linear-gradient` (ou `radial-gradient`) para transparente em todos os lados que não encostam na borda da tela, com 15 a 30% da altura/largura de transição. Vale no desktop e no celular, onde o corte costuma aparecer porque a arte é cortada para caber.
- **Troca de seção com cor diferente** (claro para escuro e vice-versa): nunca com um degradê linear de dois tons (vira "faixa cinza turva" com começo e fim marcados). Prefira, nesta ordem: (1) **sobreposição com borda orgânica**: a seção escura sobe sobre a clara com topo curvo ou ondulado (raio grande, ou `clip-path`/SVG com curva suave), com a arte ou o grão atravessando a emenda; (2) **degradê suavizado** de várias paradas (curva ease/smoothstep, 6+ stops, sem cinza médio sujo, passando por um tom intermediário da própria paleta) e longo (160 a 280 px), de modo que nenhuma borda do degradê seja perceptível; (3) elemento de ligação (forma, linha, arte que atravessa as duas). Corte reto só se for escolha explícita de design (faixa de contraste) e nunca em arte, gradiente ou textura. Conferir em captura ampliada: se o olho enxerga onde o degradê começa ou termina, refaça.
- **Nada cortado pelo próprio contêiner:** `overflow: hidden` não pode decepar arte no meio de uma forma (círculo, onda, texto); ou a forma sai inteira pela borda da tela, ou desaparece com fade antes.
- **Conferência:** abra a captura de cada largura (1440, 375, 320) olhando só o limite inferior e laterais de toda arte; qualquer quina reta onde não há borda de tela é defeito (should-fix; must-fix se aparece no primeiro viewport).

## Campo ou bloco que aparece e some: o layout se ajusta sozinho, com animação suave

Qualquer campo, bloco, aviso, linha de lista ou ação que apareça ou suma por condição (opcional, depende de outra resposta, só para um perfil, adicionar ou remover item) segue isto:

- **Nunca aparece nem some "no seco" e nunca deixa vão.** O espaço que ele ocupa abre e fecha animado (altura, e largura quando estiver numa linha de grid com vizinhos), junto com fade e um deslocamento curto (4 a 8 px). Os vizinhos deslizam até a nova posição em vez de saltar. Sem buraco no meio nem depois da animação.
- **Um primitivo só para isso** (ex.: `Reveal`/`Collapse` em `components/ui`), reaproveitado em todo o projeto: recebe `isOpen`, anima com `grid-template-rows: 0fr` para `1fr` (altura) e, em linha de grid, a coluna ou o `flex-basis` quando precisar, `opacity`, `transform`, tokens de duração (`--duration-base` a `--duration-slow`) e `--ease-out`. Nada de `display: none` ou `return null` direto para esconder campo condicional.
- **Acessível:** fechado, o conteúdo sai da ordem de tabulação e da leitura (`inert` ou `aria-hidden` mais `visibility: hidden` depois da transição); o foco nunca fica preso num campo que fechou (se o foco estava nele, volta ao campo que causou a mudança). Valor e erro do campo fechado deixam de contar na validação, como já valia antes. Anúncio do que mudou só quando ajuda (ex.: `aria-live` polido para aviso que surge).
- **`prefers-reduced-motion`:** a mudança fica instantânea, mas o layout continua sem vão.
- **Conferência:** alternar a condição várias vezes (rápido também) nas larguras 1440, 375 e 320, em tema claro e escuro, com captura ou vídeo curto do meio da transição; sem salto, sem sobreposição, sem vão, sem scroll que pula. Campo condicional sem esse tratamento é **should-fix**; salto que desloca o que o usuário está lendo ou digitando é **must-fix**. O briefing ao `designer` repete esta regra.

## Lista que muda: entrar, sair e reordenar sem pular

- **Identidade:** chave é o id do registro, nunca índice (o nó reaproveitado troca o texto em vez de se mover), valor novo por render ou `id-índice`; o elemento da lista não leva chave de ordenação ou filtro.
- **FLIP:** meça, mude, inverta com `translate`, toque. Linha só por `transform`; a lista anima a própria altura uma vez; nunca `height`, `top` ou `margin` por linha nem transição para `height: auto` (use o `Reveal`).
- **Ordem:** quem sai faz fade (150 a 180 ms, escala .98) e aos 2/3 dele as de baixo fecham o vão; quem entra espera o vão abrir pela metade (200 a 250 ms, 8 px). Ordenar, filtrar e reordenar movem todas juntas, 250 a 350 ms, sem cascata nem quique; cascata só em quem entra (30 a 80 ms, até 240 ms no total).
- **Interrompível:** mudança no meio parte de onde a linha está na tela, sem fila. A linha que mais viaja sobe de camada e tem fundo opaco; linha fora da tela antes e depois só aterrissa; em `<tr>` a cópia que sai perde a largura das colunas: faça o fade da própria linha e depois remova.
- **A linha de quem usa não anda sozinha:** mudança de outra pessoa não move a linha com foco, sob o cursor ou em edição. Item novo no topo de feed entra animado se a pessoa está no topo; mais abaixo, a posição não muda (corrija o `scrollTop` à mão) e um botão com a contagem leva ao topo. Chat: mensagem antiga carregada acima preserva a posição; a nova só cola no fim se a pessoa já está lá.
- **Leitura e teclado:** uma região `role="status"` por página diz o resultado uma vez (nunca uma fala por linha nem `assertive`); a cópia que sai é `aria-hidden` e `inert`; ao remover a linha com foco, passe o foco antes à próxima, à anterior ou ao título da lista, nunca a `<body>`. Movimento reduzido: um quadro, e quem entra faz fade de 150 ms.

## Troca de página: nunca de uma vez

Mudar de link sem nenhum movimento parece falha. Toda navegação interna tem uma passagem curta, feita uma vez só, na casca do app, para todas as páginas.

- **Só a área de conteúdo se move;** menu, barra superior e o que é comum às duas páginas ficam parados, cada peça da casca com `view-transition-name` próprio e sem animação (aparece o elemento vivo, não um retrato), e a área da página é recortada na própria caixa. O item do menu muda de destaque no clique, antes de a página chegar.
- **Fade com deslocamento de 4 a 8 px, de 150 a 220 ms,** por `@view-transition`, `ViewTransition` do React ou animação de entrada na casca. A animação nunca atrasa a navegação nem o primeiro clique na página nova.
- **Página que demora** mostra o esqueleto dela com a mesma passagem; o conteúdo troca com o esqueleto sem piscar nem repetir a entrada.
- **Não dispara** em filtro, busca, aba, dia escolhido, painel aberto por cima, evento de tempo real ou atualização do mesmo endereço: só quando a página muda.
- **Orçamento de 100 ms:** a passagem só roda se o que ela precisa já chegou; passou disso, não há deslocamento e o que chega (esqueleto ou página) entra só em fade de 160 ms, com a página velha viva até lá. Nunca `await` de rede no callback da transição (o navegador para de pintar e desiste em 4 s); navegar de novo pula a que roda.
- **Nome de transição é único na página:** nome fixo em `.map()` repete, o navegador lança `InvalidStateError` e nada anima. Para o item aberto viajar (avatar, título, capa; até três), nomeie só as peças dele antes da captura e limpe ao fim.
- **Rolagem e foco:** restaure a rolagem dentro do callback, antes da captura nova (Voltar restaura, o resto vai ao topo; nunca depois nem suave); o foco vai ao `h1` (`tabindex="-1"`, `preventScroll`) e, na volta, ao item aberto.
- **Bordas:** o gesto de voltar do iOS já anima (`hasUAVisualTransition`): sem passagem nossa. Sem `startViewTransition`, a página entra sozinha em fade. Site de várias páginas sem roteador: `@view-transition { navigation: auto; }` só em `prefers-reduced-motion: no-preference`.
- Voltar e avançar usam a mesma passagem e devolvem a posição de rolagem. Com `prefers-reduced-motion`, a troca é imediata.

## Abas: o marcador anda até a aba clicada

- **Um marcador só por grupo,** que desliza e muda de largura da aba atual até a escolhida, passando pelas do meio, de 200 a 300 ms. Nunca some de uma e aparece em outra. Cliques rápidos continuam de onde o marcador está. Vale para abas, controle segmentado e navegação por seções, inclusive quando cada aba é um link.
- **A aba escolhida fica no endereço,** como filtro, ordem e página: recarregar, voltar e mandar o link abrem a mesma vista.
- **A posição inicial já nasce certa,** sem animar ao carregar a página, e acompanha a mudança de largura, de fonte e de contagem.
- **O conteúdo troca com fade curto,** na direção do movimento quando ajudar, sem salto de altura.
- **Ícone quando ajuda a reconhecer a aba.** Se entra, entra em todas do grupo, à esquerda do texto e com significado próprio. Se os nomes já bastam, fica sem. Registre a escolha no resumo.
- Aba que não cabe: a faixa desliza e traz a aba escolhida para a área visível.
- **Revisão:** link ou aba que troca sem passagem é **should-fix**; passagem que pisca, repete ou atrasa é **must-fix**.

## Texto e número que mudam

- **Número que atualiza usa `tabular-nums`** em fonte com `tnum` (meça "1" e "8"; prova: 1111, 8888, 4040 e 7171 sem animação têm larguras iguais). Alinhe por casa decimal, com sinal, moeda e sufixo em casas próprias, e fixe as casas decimais (`Intl.NumberFormat`).
- **Só o que mudou se mexe:** o contador rola só os dígitos alterados, do valor antigo ao novo, uma vez (400 a 500 ms, `--ease-in-out`, 30 ms por dígito da direita para a esquerda), e a primeira renderização não anima. Nunca conte de 0 passando por todos os valores: números que ninguém lê, largura que treme, região viva inundada.
- **Largura só muda se o conteúdo mudou;** rótulo de dois estados (salvar, salvando) empilha os dois na mesma célula de grid e o mais largo define o tamanho. Direção (subiu, desceu) nunca só por cor: sinal, seta em casa reservada ou texto acessível.
- **Muitas atualizações por segundo:** tabela ao vivo não rola, só `tabular-nums` e fundo no valor alterado por 1 s; cronômetro rola segundos e minutos, mostra centésimos em texto simples e calcula de `Date.now()`, não de ticks.
- **Texto em fluxo (resposta de assistente):** palavra inteira por vez, anexada sem renderizar de novo o que já está, markdown por bloco terminado, alinhado à esquerda e sem `text-wrap: balance` até o fim; o rolar-junto solta quando a pessoa sobe mais de 24 px.
- **Leitor de tela:** cópia escondida só com o valor final e a visual em `aria-hidden`; `aria-live="polite"` só no que a pessoa espera (total depois de editar, contagem depois de filtrar); relógio, cronômetro e porcentagem de progresso não são região viva (`role="timer"` ou `aria-hidden`, só marcos anunciados); fluxo usa `aria-busy` e anuncia frases, não fragmentos. Movimento reduzido: muda no lugar.

## Aviso passageiro (toast): pilha, tempo e leitura

O que é toast e quando usar está em `acabamento-visual.md`; aqui, como se move, quanto dura e como é lido.

- **Página parada:** pilha `position: fixed`, fora do fluxo (o `layout-shift` medido soma zero). Entra do canto em 250 a 350 ms e sai em 200 ms. Até três à vista: o da frente inteiro, os de trás recuados 12 a 14 px a .95 e .90, sem texto; o quarto espera, `inert`. Hover ou foco abre a pilha em lista (10 px entre eles, dentro da área de toque).
- **Duração:** 1,8 s mais 55 ms por caractere, de 4 a 10 s; erro e aviso ×1,5 (até 15 s); com ação, no mínimo 6 s, e erro com ação até alguém resolver; carregando até resolver, e resultado em menos de 600 ms espera, para o carregando não piscar. O relógio corre só no da frente, para em hover, foco na pilha, toque e aba oculta, e depois de uma pausa sobra ao menos 1 s.
- **Muda no lugar:** promessa é um toast só (o conteúdo velho sai em 140 ms e só então entra o novo); mensagem repetida é o mesmo toast com contador e relógio reiniciado; evento recorrente leva `id`; laço conta e avisa uma vez.
- **Desfazer em vez de perguntar:** ação reversível acontece na hora, com toast e Desfazer (6 s ou mais, anel que esvazia). O servidor recebe na hora, para os outros verem ao vivo, e Desfazer é a ação inversa; confirmar só o permanente. Decisão é diálogo; erro que bloqueia aparece junto da causa.
- **Corpo:** título curto, no máximo uma linha de descrição e uma ação com verbo; gravidade com cor e glifo. A pilha sobe acima da barra inferior e de botão fixo; no celular, 16 px de margem e área segura. Deslizar para a borda dispensa (`arrastar-e-selecionar.md`).
- **Leitura:** duas regiões vivas criadas na partida, `role="status"` (sucesso, informação, carregando) e `role="alert"` (erro, aviso), com o texto escrito uns 120 ms depois. O foco nunca vai ao toast; um atalho (F8) leva à pilha e Escape devolve; ao fechar o focado, o foco vai ao próximo, nunca a `<body>`. Diálogo modal deixa a pilha `inert`: os avisos dele vão numa pilha dentro dele. Movimento reduzido: fade de 150 ms; anel e spinner seguem girando.

## Hover com intenção: menu, submenu, dica e cartão

Essas regras moram nos primitivos `Menu`, `Tooltip` e `Popover`, não em cada tela.

- **Submenu abre por intenção, não por atraso:** ponteiro abaixo de 0,1 px/ms nos últimos 100 ms (uns 100 ms depois de parar); passar por cima não abre; clique, toque, Enter, Espaço e seta para a direita abrem na hora.
- **Triângulo seguro:** do último ponto do ponteiro no item aberto à borda mais próxima do painel, 8 px de folga nas pontas. Dentro dele e indo ao painel (≥ 0,5 px nos últimos 40 ms), painel e destaque seguram, e cada movimento renova 300 ms; sair, voltar ou parar 300 ms entrega ao item sob o ponteiro.
- **Destaque por `data-active`, não `:hover`** (que seguiria o ponteiro pelos itens que o triângulo ignora). Folga ao sair: 300 ms em menu e cartão, 100 ms em dica; vão de 4 a 8 px até o painel se cobre com `::before` transparente. Clicar no gatilho não fecha o que o hover abriu.
- **Dica:** a primeira abre após 500 ms parado (fade e escala .98 em 140 ms, sai em 100); com uma aberta, ou até 300 ms depois de fechar, a próxima abre na hora e a dica desliza (200 ms) com o rótulo em crossfade. Escape, rolagem e apertar o gatilho a escondem até o ponteiro sair. **Cartão:** cerca de 500 ms depois de parar, e fica enquanto o ponteiro estiver no gatilho, no cartão ou entre os dois.
- **Dica nunca é essencial:** nome e atalho em uma linha; botão de ícone leva o texto em `aria-label`, nunca `title`; texto truncado só ganha dica quando cortado (`scrollWidth > clientWidth`).
- **Toque:** em JS ignore `pointerType === "touch"`, decidido a cada evento (notebook com toque tem os dois). Toque nunca abre dica nem cartão; menu abre no toque e fecha no segundo. O resto da regra de hover está em `estados-e-teclado.md`.
- **O que o hover abre, o teclado abre:** setas, Enter e Espaço no submenu, seta para a esquerda ou Escape volta ao item pai; dica em `:focus-visible`; cartão com 500 ms de foco; ação revelada também em `:focus-within`. Movimento reduzido mantém os tempos e tira só escala e deslize.
