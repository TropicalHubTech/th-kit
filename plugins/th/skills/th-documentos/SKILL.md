---
name: th-documentos
description: >-
  Regra da Tropical Hub para qualquer documento (PDF, Excel, deck, relatório, proposta, handoff): identidade visual 2027 (skill th-2027), logo bem aparente, fontes estáticas nítidas, páginas sem buraco. Use ao gerar documento ou PDF.
---

## Documentos da Tropical Hub: identidade 2027, logo bem aparente

Todo documento (PDF, Excel quando fizer sentido, deck, relatório, análise, proposta, handoff), inclusive interno e rascunho, segue a **identidade 2027** (`th-2027`) e leva a **logo bem aparente**. Não vale para código, config e arquivo técnico.

- **De onde vem o visual:** leia a `th-2027` e a referência de marca dela antes de montar e use as cores, as fontes e os arquivos de lá. Nunca invente paleta nem fonte.
  - **Miolo:** fundo creme claro ou branco, texto em verde profundo, linhas finas; cor de situação e de gráfico pelos tokens de `assets/tokens.scss` da `th-2027`.
  - **Capa:** verde profundo com a logo creme, ou creme com a logo verde. O gradiente da folha aparece em um lugar só (a folha, um filete), nunca como fundo de página nem em número.
  - **Título** em Libre Baskerville 400; texto, tabela, número e rótulo em Albert Sans, com algarismos da mesma largura (`font-variant-numeric: tabular-nums`) em tabela.
- **Modelos prontos** (`review-projeto`, `pre-projeto`, `handoff-cliente`, `alinhamento-semanal`, `proposta-comercial`, `proposta-deck-th`): ficam no design system anterior, `https://claude.ai/artifact/SL7o5wKd3Lo5CtN5Tei3SK`, em `project/templates/`. Aproveite deles a estrutura e a ordem do conteúdo; cor, fonte e logo são as de 2027. Não entregue documento com o visual anterior, nem os dois misturados.
- **Logo:** só os arquivos de `assets/brand/` da `th-2027`, nunca redesenhada nem trocada por texto. Fundo claro: `logo-2027-verde.png`; fundo escuro: `logo-2027-creme.png`. Em destaque na capa e menor no cabeçalho ou rodapé de todas as páginas. Em Excel, no topo da primeira aba, com verde profundo e creme nos cabeçalhos. O selo "interno" é um elemento a mais, não motivo para pular a identidade.
- **PDF:** HTML com os tokens, gerado pelo Chrome headless (`google-chrome --headless=new --no-sandbox --print-to-pdf=... --no-pdf-header-footer`). Renderize uma ou duas páginas em imagem e confira: logo visível, cores e fonte certas, sem corte nem sobreposição.
- **Fontes nítidas: nunca Google Fonts por `<link>`/`@import`** (o Chrome embute a fonte variável como Type 3, que muitos leitores mostram borrada). Use fonte **estática** local: baixe `.woff2` por peso (`npm pack @fontsource/libre-baskerville @fontsource/albert-sans`, arquivos `<fonte>-latin-<peso>-normal.woff2`, OFL), guarde ao lado do documento (ex.: `tenants/assets/fonts/`) e declare com `@font-face`. Evite caractere fora da fonte (✓, ★, emoji); use SVG inline. **Confira:** `pdffonts arquivo.pdf` sem nenhuma linha `Type 3`, e um recorte a 200 dpi (`pdftoppm -r 220 -x .. -y .. -W .. -H ..`) com número grande e texto pequeno. Em Excel, fonte instalada no computador de quem abre ou a padrão do Office.
- **Páginas iguais e sem buraco:** o corpo da página é uma coluna flex que distribui a sobra igual entre os blocos, e o último bloco termina sempre à mesma distância do rodapé. Nenhuma página com folga maior que cerca de 12% da altura entre o último bloco e o rodapé; sobrou, aumente números, fontes e respiro ou acrescente conteúdo útil; faltou, reduza o respiro (nunca fonte abaixo de 9px). Mudou texto, renderize todas as páginas de novo. Gráfico de barras sempre a partir do zero, com a trilha acabando no maior valor da própria série; nunca eixo cortado.
- **Sem os arquivos da marca:** diga o que tentou e peça o arquivo; não entregue documento "sem marca" como pronto. Repasse esta regra a todo subagente que gera documento.
