# Responsivo: o conteúdo decide o ponto de quebra

Leia ao criar ou revisar layout que muda com a largura, ao escolher breakpoint ou container query, ao definir altura de tela cheia, barra fixa no celular, teclado virtual e área segura, e ao tratar o que depende de hover ou de toque. O que já existe fica lá: tabela que vira cards pela largura do contêiner e as larguras de conferência em `seletores-e-tabelas.md`; rolagem horizontal, coluna de conteúdo centrada e toast fora da área segura em `acabamento-visual.md`; primitivos de layout com props responsivas, `Split`, `Show`/`Hide` por container query em `telas-e-primitivos.md`; diálogo que vira folha no celular e largura mínima de campos lado a lado em `formularios-e-dialogos.md`; barra lateral, trilho e gaveta na skill `th-sidebar`; hover e alvo de toque em `estados-e-teclado.md`.

Tamanho é um sistema: cada componente muda de forma quando as próprias partes deixam de caber, texto e respiro da página se movem de forma contínua entre dois tamanhos, e toda tela responde à janela real (barra do navegador, teclado, entalhe) e ao dispositivo de entrada em uso, não à largura da tela.

## Onde fica o ponto de quebra

- **Meça, não escolha.** O ponto é a soma das larguras mínimas úteis das partes mais os gaps e o padding, arredondada para cima ao próximo 0,25 rem. Exemplo de conta: quatro colunas de 176, 120, 96 e 96 px, três gaps de 12 px e 2 × 8 px de padding somam 540 px, ou 33,75 rem. Na prática, estreite o contêiner até a primeira coisa quebrar (rótulo que quebra, valor que trunca, coluna esmagada, rolagem lateral) e ponha a mudança ali, com o dado mais longo real e o texto mais longo do produto, nunca texto de enchimento. No console, com o contêiner medido:

```js
const cut = (node) => [node, ...node.querySelectorAll("*")].some((el) => el.scrollWidth > el.clientWidth + 1);
for (let width = 1200; width >= 280; width -= 4) {
  container.style.width = `${width}px`;
  if (cut(container)) { console.log(width, `${width / 16}rem`); break; }
}
container.style.width = "";
```

- **O componente pergunta ao próprio contêiner (`@container`); só a casca pergunta à janela (`@media`).** Um card, uma tabela ou um formulário aparece na coluna principal, num painel lateral, num diálogo e numa célula de grade, e só o contêiner sabe o espaço que tem. `@media` fica para a casca (barra lateral, cabeçalho, grade geral) e para o que é de fato da janela (área segura, teclado, orientação).
- **Três armadilhas do contêiner.** O elemento não consulta a si mesmo: o contêiner é o invólucro (`container: nome / inline-size`) e as regras vão nos filhos. Com `inline-size` a largura não pode vir do conteúdo: dentro de um pai que encolhe ao conteúdo (item flex automático, `inline-block`, trilha de grade automática, caixa absoluta) o contêiner colapsa a zero, então dê a ele largura (`flex: 1; min-width: 0` ou `width: 100%`). `container-type: size` também contém a altura e a colapsa se ela não for fixa: só para painel de altura fixa.
- **Consultas em `rem` (contêiner) e `em` (media), em sintaxe de faixa:** `@media (width >= 48em)` e `@container card (width < 22.5rem)`. Elas acompanham o tamanho de texto da pessoa (quem usa texto maior cai na forma estreita mais cedo, que é o certo), e a faixa elimina o `767.98px` e a sobreposição de `max-width: 768px` com `min-width: 768px` em 768 exatos. Confira que o Sass do projeto compila a faixa.
- **Uma direção por componente.** Mobile-first por padrão (a base é a forma mais estreita e cada consulta acrescenta espaço, em `>=`). Desktop-first (`<`) só em ferramenta densa de desktop cuja visão pequena é desenhada de propósito. Os dois no mesmo componente criam regras que se desfazem.
- **A consulta de fora deixa folga para a de dentro.** Quando a casca recolhe a barra lateral para dar espaço à coluna principal, o ponto da casca fica 8 a 16 px acima da largura em que o conteúdo da coluna quebraria. Sem a folga, nesses poucos pixels (ou durante a animação da barra), a tabela vira cards e volta. Ex.: a tabela precisa de 540 px, a casca mede 800 px, a consulta fica em 51 rem.

## Formas do layout, não dispositivos

Cada mudança de forma é decidida por conteúdo e mantém as mesmas coisas na mesma ordem. Reorganizar não esconde o que as pessoas vieram buscar; coluna que sai no celular só sai se o detalhe a mostra.

| De, para | Quando (a regra do conteúdo) |
|---|---|
| Lista com detalhe ao lado, para um painel só | O detalhe ficaria mais estreito que ~26 rem: a lista é a página, o detalhe entra por cima com um Voltar que devolve a mesma rolagem. |
| Barra de ações, para ações mais menu "mais" | As ações não cabem (medido, não por breakpoint): as de menor prioridade vão primeiro para o menu, a principal nunca. |
| Formulário de duas colunas, para uma | Um campo ficaria mais estreito que o maior valor esperado nele: uma coluna, rótulo acima, botão principal em largura total embaixo. |
| Dicas e cartões de hover, para toque | Pelo dispositivo de entrada, nunca pela largura: toque ou pressão longa abrem. |

Layouts que não precisam de ponto de quebra (pilha, grupo que quebra linha, grade `repeat(auto-fit, minmax(min(16rem, 100%), 1fr))`, barra que quebra embaixo do conteúdo) vêm primeiro; consulta só onde um componente muda de forma.

Mudança de forma causada pela pessoa (recolher a barra, abrir um painel, girar o aparelho) anima com os tokens de movimento, só com `transform` e `opacity`, e o item que vai de um lugar a outro desliza de onde estava. Arrastar a borda da janela muda a forma de uma vez, uma só vez por travessia do ponto.

## Texto e respiro fluidos

- **Fluido é só:** gutter da página (16 a 40 px), espaço entre seções (32 a 80 px), título de página (22 a 28 px em app) e texto de display. **Fixo:** texto de controle, ícone, borda, raio, altura de linha de tabela, padding de botão, campo e item de menu. App cujos botões crescem com a janela parece página, não ferramenta.
- **Faixa de 360 a 1280 px** (320 se há suporte ao menor celular ou a 400% de zoom sobre 1280). Fora dela o valor é fixo; a coluna de conteúdo para de crescer onde `max-inline-size` a limita (texto de leitura entre 45 e 75 caracteres por linha, `~65ch`, em toda largura: tela larga ganha colunas ou margem, nunca linha mais longa).
- **Fórmula, sempre com `rem` no meio para o zoom funcionar:** `clamp(mín, intercepto_rem + inclinação·vw, máx)` com inclinação = (máx − mín) / (largura final − largura inicial) e intercepto = mín − inclinação × largura inicial. De 16 a 20 px entre 360 e 1280: `clamp(1rem, 0.9022rem + 0.4348vw, 1.25rem)`. O máximo é no máximo 2,5 × o mínimo, ou o texto não chega a 200% de zoom (WCAG 1.4.4); display que precisa crescer mais que isso começa em pelo menos 26 px ou ganha um segundo degrau em um ponto de quebra. Nunca `font-size: 4vw` nem `clamp` cujo meio é só `vw`. Dentro de componente, use `cqi` no lugar de `vw`. Os valores ficam como tokens no CSS global, nunca soltos nos módulos.

## Altura de tela, teclado e área segura

- **Altura:** em cascas de app, chat e checkout, `min-height: 100vh; min-height: 100dvh`, para a barra de baixo ficar acima da barra do navegador; `100svh` em hero (não cresce nem reflui quando a barra some); `100lvh` só em fundo que precisa passar por baixo das barras. `100vh` sozinho no celular é a altura maior, e os 80 a 150 px de baixo ficam sob a barra do navegador. Nunca fixe altura com `window.innerHeight` lido uma vez.
- **Teclado é parte da janela.** Ele cobre cerca de 40% da tela (≈ 290 a 340 px). A barra de ação fixa e o campo de mensagem ficam acima dele: com `interactive-widget=resizes-content` no meta de viewport o Chrome do Android encolhe a janela de layout e o `dvh`; o iOS Safari ignora isso e só encolhe a janela visual, então leia `window.visualViewport` (altura e `offsetTop`), escreva a altura coberta numa variável CSS num ouvinte de `resize` e suba a barra por ela. A barra de abas inferior some enquanto se digita, e o campo focado rola para ficar acima da barra.
- **Área segura:** o meta de viewport leva `viewport-fit=cover` (no Next, `viewport.viewportFit`), e toda barra fixa e tela de borda a borda usa `padding: max(<respiro do desenho>, env(safe-area-inset-bottom))` (e as outras bordas). Fundo vai até a borda, conteúdo fica dentro. Referências em retrato: embaixo 34 px (21 em paisagem), em cima 47 a 59 px, nas laterais em paisagem 47 a 59 px. Sem `viewport-fit=cover` o recuo é zero e o navegador deixa faixas; com ele e sem `env()`, o conteúdo fica sob o entalhe.

## Toque e ponteiro

- **Largura é para layout; `pointer` e `hover` são para a entrada,** e os dois mudam durante a sessão (tela de toque conectada, dobrável). Um iPad Pro tem 1024 a 1366 px e um dedo; uma janela estreita de desktop tem mouse. Se o JavaScript precisa saber, leia `matchMedia("(pointer: coarse)")` e ouça `change`.
- **Hover só como extra, com o caminho do teclado e do toque:** regras em `estados-e-teclado.md`. Menu abre por clique e toque; o hover pode abrir mais cedo com mouse.
- **Alvo de 44 px sob `(any-pointer: coarse)`,** que pega também o notebook com tela de toque (como crescer o alvo: `estados-e-teclado.md`).
- **Campo com texto de pelo menos 16 px no toque** (`font-size: max(16px, 1em)` sob `(pointer: coarse)`), ou o iOS dá zoom na página ao focar. Nunca resolva isso bloqueando o zoom: `maximum-scale=1` e `user-scalable=no` são proibidos.

## Nada de largura fixa

- Bloco de layout usa `inline-size: min(100% - 2rem, 75rem)` ou `max-inline-size`, nunca `width: 1200px`; `min-width` acima de 320 px num bloco rola de lado no celular.
- Filho de flex ou de grade que guarda texto leva `min-width: 0` (e trilhas `minmax(0, 1fr)`), ou uma palavra longa alarga tudo. Mídia leva `max-inline-size: 100%; block-size: auto`, com `width` e `height` no elemento e `sizes` coerente com o layout. Dado de usuário sem espaço (URL, hash, e-mail) leva `overflow-wrap: anywhere`.
- Tudo reflui em 320 px CSS (ou 1280 px a 400% de zoom) sem rolagem horizontal (WCAG 1.4.10). Só mapa e bloco de código rolam dentro do próprio quadro; tabela não rola de lado: vira cards (`seletores-e-tabelas.md`).

## Conferência

- **Larguras:** 1440, 1024, 768, 390 e 320 px. Arraste a janela devagar de 1920 a 320 px e anote a primeira quebra de cada componente; em cada largura, `document.documentElement.scrollWidth` não passa de `innerWidth`.
- **Dispositivo de entrada:** no modo de toque do DevTools, toque num botão e confirme que nenhum hover fica preso, que toda ação revelada por hover está visível e que os alvos têm 44 px. Com zoom do navegador em 200%, nada se sobrepõe nem some.
- **Altura e teclado:** em celular de verdade (ou diga que não foi possível), abra o campo de mensagem e veja a barra de ação acima do teclado e o botão de baixo fora da barra do navegador.
- **Movimento reduzido e tema claro e escuro** nas larguras acima, olhando a troca de forma.
- **Revisão:** rolagem horizontal em 320 px, ação só por hover e viewport que bloqueia zoom são **must-fix**; `100vh` sem `dvh` em tela com barra inferior, consulta em `px` dentro de componente que devia perguntar ao contêiner, largura fixa em bloco de layout e fonte fluida sem `rem` são **should-fix**.
