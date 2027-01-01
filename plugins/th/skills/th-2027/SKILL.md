---
name: th-2027
description: Identidade visual 2027 da Tropical Hub, para app e para site. Cores (Verde Profundo, Creme e o gradiente da folha, do laranja ao magenta), Libre Baskerville com Albert Sans, folha com veio, logos e unidades, e a camada de produto que a marca não traz, com tokens prontos em claro e escuro com contraste conferido, botão, barra lateral, formulário, tabela, situação, gráfico, tela vazia, e-mail e movimento. Traz também o roteiro para repensar o design de um app que já existe sem quebrar o que funciona. Use ao criar, redesenhar, repensar ou revisar o visual de qualquer app, site, landing page, e-mail, post ou peça da Tropical Hub, ao trocar a identidade antiga pela nova, ao criar tokens, tema claro e escuro, logo ou ícone do app, e quando disserem "padrão Tropical", "design 2027", "TH 2027", "rebrand" ou "cara da Tropical".
---

# TH 2027

A marca foi desenhada para site. Um app é outra coisa: a pessoa passa o dia nele, com texto pequeno, tabela, formulário e tema escuro. Por isso a skill tem dois caminhos sobre a mesma marca. Escolha um antes de desenhar.

| Vai fazer | Leia |
|---|---|
| App: tela, componente, tema, e-mail do sistema | `references/app.md` |
| Trocar o visual de um app que já existe | `references/rethinking-an-app.md`, depois `references/app.md` |
| Site, landing page, post, deck | `references/brand.md`, `references/site-components.md`, `references/site-patterns.md` |
| Logo, folha, unidade, estampa, uso da marca HubSpot | `references/brand.md` |

Como a tela se comporta (estados, formulário, lista, movimento, texto, responsivo) é da `th-ui-screens`; barra lateral, `th-sidebar`; painel e gráfico, `th-dashboard`; conversa, `th-chat`. Esta skill diz só com que cara isso aparece. Se as duas discordarem num valor visual, vale esta.

## Arquivos

- `assets/tokens.scss`: tokens de app, claro e escuro. Copie para o projeto; não reescreva de memória.
- `assets/_forest.scss`: a superfície verde (barra lateral, entrada), que redefine os mesmos papéis de cor.
- `assets/brand/`: logos verde e creme, folha em SVG e PNG, máscaras do corpo e do veio, folha de sinapses, estampa.
- `assets/units/`: lettering oficial das quatro unidades, para usar como máscara.
- `scripts/contrast.py <tokens.scss>`: confere o contraste dos pares nos dois temas.
- `examples/starter.html`: página de site com tudo junto. Não é modelo de app.

## Vale em tudo

- **Cores da marca:** Verde Profundo `#10312B` é a âncora; Creme `#FDF5EB` é o fundo claro; laranja `#FF4800` e magenta `#E40694` vivem no gradiente da folha e em destaque pequeno.
- **O gradiente é raro.** Folha, um botão principal por vista e, em site, uma palavra de título. Espalhado, ele deixa de apontar para o que importa.
- **Fontes:** Libre Baskerville 400 só em título; Albert Sans em todo o resto. Botão, rótulo, número e campo nunca em Baskerville.
- **Botão é retângulo de cantos arredondados,** nunca pílula.
- **Folha:** sempre a oficial, com o veio. Veio escuro no claro, creme no escuro.
- **Logo:** só o arquivo oficial, com 120 px de largura no mínimo, sem distorcer, recolorir nem digitar com fonte.
- **Contenção.** Na dúvida entre mais um efeito e mais respiro, respiro. Folha caindo, brilho, vidro e 3D são de página de site.
