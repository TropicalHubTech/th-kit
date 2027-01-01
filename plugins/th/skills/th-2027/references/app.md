# App: a marca em tela de trabalho

## Tokens

Copie `assets/tokens.scss` e `assets/_forest.scss`. A tela usa papel (`--color-text-muted`, `--color-raised`), nunca o hexadecimal nem a cor da marca. Se o app já tem nomes de token, mantenha os nomes dele e troque os valores: renomear tudo mistura mudança visual com mudança de código e esconde defeito.

Os dois temas saem de `light-dark()` sobre `color-scheme`: uma propriedade no `<html>` troca o tema, sem script antes da primeira pintura e sem bloco duplicado.

Mudou ou acrescentou cor, rode `scripts/contrast.py` no arquivo de tokens do app. Mínimo de 4,5:1 em texto e 3:1 em contorno de controle, ícone e preenchimento, nos dois temas e em toda superfície onde a cor aparece.

## O que muda em relação à marca, e por quê

| Na marca | No app | Motivo |
|---|---|---|
| Gradiente da folha no botão, texto branco | `--gradient-action`, os mesmos tons mais escuros | Branco no laranja puro dá 3,4:1 |
| Magenta e laranja como destaque de texto | Só na folha, no botão principal e em desenho | Não têm contraste para letra pequena no creme |
| Baskerville em H1 a H4, até 108 px | Só no título da página, no título da entrada e em número de abertura, quando houver | Serifa em rótulo e tabela cansa e desalinha |
| Corpo de 18 px | 14 a 15 px, 13 px no secundário, 12 px no mínimo | Densidade de trabalho |
| "Bora conectar →" | O verbo da ação | A frase é do site |
| Preto `#080808` de fundo escuro | Verde muito escuro (`#0c1a17`) | Preto puro com texto creme vibra em uso longo |
| Estampa, 3D, folha caindo | Fora | Disputam com o trabalho |

## Superfícies

- **Três planos no claro:** página creme, área de apoio um tom acima, cartão branco. No escuro, os mesmos três em verdes que clareiam. Separe por plano e linha fina; sombra só no que flutua (menu, diálogo, cartão arrastado).
- **A superfície verde** (`forest`) é da barra lateral, da barra de baixo no celular e das telas de entrada. É igual nos dois temas e redefine os papéis de cor, então qualquer componente funciona nela sem variante própria. A página fica dentro dela, como um cartão de cantos arredondados.
- **Medidas:** respiro de cartão em `--card-inset` (24 px, 16 no celular); cantos de 6 px na etiqueta, 8 no controle pequeno, 12 no controle e no bloco dentro de cartão, 16 no cartão. O porquê, com as outras regras de acabamento: `th-ui-screens/references/visual-refinement.md`.
- **Nada de fundo colorido em bloco de conteúdo** para "dar vida". Cor aparece onde significa alguma coisa.

## Botão

- Principal: gradiente de ação, um por vista. Diálogo aberto é outra vista.
- Secundário: contorno de 1 px em `--color-control-line`. Discreto: sem contorno. Texto: sublinhado leve. Perigo: vermelho sólido, só na confirmação do que não volta.
- Alturas `--control-sm/md/lg`; no toque, 44 px. Raio menor no pequeno, 12 px no grande. A borda em gradiente da marca é do site.
- Item selecionado, aba ativa e filtro ligado não usam o gradiente: usam `--color-selected` com texto forte.

## Situação, categoria e gráfico

- **Significado** (sucesso, atenção, perigo, informação) tem três peças: texto, preenchimento e fundo leve. Sempre com rótulo ou ícone ao lado, nunca só a cor. Nenhum deles é um tom do gradiente, para a marca não parecer alerta.
- **Categoria** criada pela pessoa ou pelo sistema usa os nove `--tone-*`, ícone na tinta e fundo no `-tint`. A ordem importa: vizinhos diferem também em claridade.
- **Gráfico** usa `--chart-1` a `--chart-3`, na ordem e fixos por assunto. Não use laranja e magenta da marca como séries: lado a lado confundem quem não separa vermelho de verde.
- As cores das unidades (revops, solutions, studio, training) identificam a unidade, e só. Nunca viram situação, série ou tema do app.
- Cor de outra marca (serviço conectado, assistente) fica no logo dela.

## Marca dentro do app

- Logo no alto da barra lateral e nas telas de entrada; no trilho recolhido e no ícone do navegador, só a folha.
- A folha pode ter um papel de estado, um só, escolhido para o app: carregando a versão nova, conquista, agente trabalhando. Folha como enfeite em cartão, título ou lista, não.
- Folha que aparece na primeira pintura vai em SVG dentro da página (`assets/brand/leaf.svg`); por máscara, ela carrega depois e pisca. Com mais de uma na página, dê um id próprio ao gradiente de cada uma.
- Folha montada só com a máscara do corpo fica sem veio: use corpo e veio.
- Se o app tem nome próprio, o nome vai em Albert Sans ao lado do logo ou abaixo, sem imitar o lettering das unidades.

## Tela vazia, entrada e e-mail

- **Tela vazia:** desenho em linha fina na cor do texto, com uma única peça em cor da marca, uma frase e a ação. Mostre as direções à pessoa antes, como manda a `th-ui-screens`.
- **Entrada (login, convite, código):** superfície verde, logo creme, título em Baskerville, uma coluna estreita.
- **E-mail do sistema:** faixa verde com o logo creme em imagem e o título em Baskerville; corpo branco sobre creme; botão no gradiente de ação com `#e02056` de cor sólida para quem não desenha gradiente; link `#c90482` no claro e `#ff6fc4` no escuro. Toda família termina numa fonte que o leitor de e-mail tem.

## Fontes

Carregue Albert Sans (variável) e Libre Baskerville 400 pelo carregador de fontes do framework, servidas pelo próprio app. Números com `font-variant-numeric: tabular-nums` no corpo inteiro. Código em `--font-code`, do sistema.

## Conferência

1. `scripts/contrast.py` sem falha no arquivo de tokens do app.
2. Nenhum hexadecimal fora do arquivo de tokens, dos desenhos e do tema de e-mail.
3. Um botão em gradiente por vista, contado tela a tela.
4. Capturas em claro e escuro, no computador, no tablet e no celular, abertas e olhadas pelas 25 regras de `visual-refinement.md`: tela cheia de dado, vazia, com erro, diálogo e menu abertos.
5. Em tons de cinza, situação e gráfico ainda se entendem.
6. Lado a lado com outro app da Tropical Hub no mesmo padrão, parecem da mesma casa.
