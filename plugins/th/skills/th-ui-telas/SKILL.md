---
name: th-ui-telas
description: Regras de interface da Tropical Hub: primitivos sem tag HTML crua, composição Name.Root, SCSS e Next.js, designer, estados, animação, formulários com erro por campo, diálogos, painel lateral (sheet), migalhas (breadcrumbs), listagens em tabela ou cards, telas vazias, abas, troca de página, calendário, contexto por cliente ou projeto (seletor de escopo), primeiro uso, primeiros passos e ajuda dentro do app, rascunho que não se perde sem conexão, situações e filas de trabalho por papel (abas, de quem é a vez, devolução, urgência, aceites), seletores e datas próprios, barra de rolagem, refino visual em 25 regras (cantos, espaço, alinhamento, ícones, peso), poluição visual, direção estética, assistir animação quadro a quadro, quadro em colunas (Kanban), arrastar e selecionar, estados e teclado, velocidade percebida, responsivo, texto de tela e tipografia em português, formatação de dados, editor de texto com formatação. Use ao criar ou editar tela, componente, formulário, tabela, diálogo, CSS ou SCSS, ao briefar o designer, ao revisar se uma tela está poluída ou uma animação está errada, ou quando o usuário disser poluído, cheio, confuso, carregado, denso demais, genérico ou com cara de IA.
---

# Interface da Tropical Hub (índice)

Esta skill é o índice das regras de interface. O texto completo de cada regra está em `references/`. **Leia o arquivo da referência antes de agir naquele assunto** (não decida de memória). Em dúvida, leia `telas-e-primitivos.md` e `componentes.md` primeiro.

| Vai fazer... | Leia antes |
|---|---|
| Qualquer tela ou componente novo; tag HTML, primitivos, designer, estados, ícones | `references/telas-e-primitivos.md` e `references/componentes.md` |
| Animação, transição, duração e curva, objeto que gira ou abre (porta, gaveta, cartão), desenho que se traça, movimento brusco ou lento, campo ou bloco que aparece e some (condicional, opcional), hover, entrada de conteúdo, arte de fundo, degradê entre seções; lista que ganha, perde ou reordena linhas, menu e dica por hover com intenção, superfície que abre do gatilho, número e texto que mudam, toast | `references/movimento-e-transicoes.md` |
| Arrastar (folha, deslize para descartar, reordenar), seleção por caixa e seleção múltipla, divisória que redimensiona painel | `references/arrastar-e-selecionar.md` |
| Quadro em colunas, Kanban, funil, roadmap em colunas, cartão que muda de etapa; quando disserem que o quadro está solto, plano ou que ninguém descobre que se arrasta | `references/quadro-kanban.md` e `references/arrastar-e-selecionar.md` |
| Estado de controle (hover, press, foco, ocupado, desabilitado, selecionado, alvo de toque), para onde o foco vai, atalhos de teclado | `references/estados-e-teclado.md` |
| Carregamento: esqueleto, spinner, progresso, mudança otimista e desfazer, pré-busca, salto de layout | `references/velocidade-percebida.md` |
| Ponto de quebra, container query, texto e espaço fluidos, altura de tela, teclado virtual, área segura, toque | `references/responsivo.md` |
| Texto de tela: botão, erro, vazio, confirmação, aviso, rótulo, maiúsculas, aspas, traços, espaço sem quebra | `references/textos-de-tela.md` |
| Mostrar número, dinheiro, porcentagem, horas, duração, data, tempo relativo, lista, plural, tamanho de arquivo, fuso | `references/formatar-dados.md` |
| Editor de texto com formatação: menu de barra, atalhos de Markdown, colagem, menção, desfazer | `references/editor-de-texto.md` |
| Criar ou editar qualquer coisa: onde o formulário mora (diálogo, no lugar, painel, página), campo, validação, máscara de valor (dinheiro, CPF, CNPJ, telefone, data), placeholder, obrigatório, diálogo ou modal | `references/formularios-e-dialogos.md` |
| Qualquer listagem de registros, tabela, cards, ordenação, comportamento da tabela (cabeçalho fixo, seleção, linha clicável, teclado) | `references/seletores-e-tabelas.md` |
| Página dentro de página, app com ou sem barra lateral, voltar, cabeçalho de página, onde estou | `references/migalhas.md` |
| Formulário ou texto longo que a pessoa digita; sem conexão, recarregar, fechar sem perder; envio que espera a conexão voltar | `references/rascunhos.md` |
| E-mail que o sistema manda (código, convite, aviso, resumo): marca, cores, tipografia, botão, modo escuro, prova | `references/emails.md` |
| Dado de vários clientes, projetos, lojas ou espaços; escolher o contexto que se vê; lista que cresce na barra lateral | `references/contexto-e-escopo.md` |
| Onboarding, boas-vindas, primeiros passos, tutorial, ajuda dentro do app, novidades, dúvida de quem usa, "está intuitivo?" | `references/primeiro-uso-e-ajuda.md` |
| Tela nova, redesenho, revisão ou julgamento do visual: cantos, espaço, alinhamento, ícones, peso, sombra, as 25 regras com fotos em computador, tablet e celular | `references/refino-visual.md` (script em `scripts/screens.ts`) |
| Tela vazia, sem resultado, sem permissão, desenho em linha, centralização da página | `references/acabamento-visual.md` |
| Troca de página, abas, controle segmentado | `references/movimento-e-transicoes.md` |
| Fila de trabalho, situação ou status de item, categoria que a pessoa cria (status, campo, opção, etiqueta) com ícone e cor, abas por papel, devolução, urgência, pedido à outra parte, aceite de termo ou declaração | `references/situacoes-e-filas.md` |
| Select, combobox, calendário, data (inclusive digitada em texto natural), faixa de dias, hora, número, arquivo | `references/seletores-e-tabelas.md` |
| Barra de rolagem, scroll fantasma, cores nativas, alinhamento, capturas do designer | `references/acabamento-visual.md` |
| Qualquer tela que atualiza sozinha (lista, chip, botão, relógio, stream), hover que revela ações, animação de entrada, "piscando" ou "flick" | `references/estabilidade-de-renderizacao.md` |
| Tela, lista, sidebar, card, barra, chip, badge ou painel: o que mostrar, orçamento de ruído, revelação progressiva, auditoria (inclusive quando disserem "poluído", "cheio", "confuso", "genérico", "cara de IA") | `references/poluicao-visual.md` |
| Sidebar ou menu lateral: geometria, regiões, recolher, gaveta | skill `th-sidebar` |
| Dashboard, painel, indicador (KPI), gráfico, medidor | skill `th-dashboard` |
| Chat ou conversa com agente de IA: transcrição, composer, streaming, ferramentas, proposta, painel de conversa | skill `th-chat` |
| Direção estética marcante ao criar UI nova ou redesenhar: tipografia, paleta, estrutura, evitar cara de modelo genérico | `references/direcao-visual.md` |
| Revisar ou entregar qualquer animação (CSS, WAAPI, SVG, timers, requestAnimationFrame) ou investigar animação estranha/travando | `references/assistir-animacao.md` (script em `scripts/frames.ts`) |

## Inegociáveis (valem mesmo antes de ler a referência)

1. Tela e componente de tela só compõem primitivos nossos; tag HTML crua só dentro de `components/ui/**`, e essa pasta só guarda primitivo genérico: estrutura de página vai em `components/layout/**` e o que é de uma funcionalidade fica em `features/<feature>/components/**`.
2. Estilo sempre SCSS (CSS Modules), nunca Tailwind; páginas sempre Server Components; ícones só Huge Icons, com o nome sempre resolvido pelo MCP `hugeicons` (nunca de memória), e marca conhecida (produto, serviço, empresa) sempre com o logo da própria marca, nunca um glifo genérico.
3. Tela e componente visual novo passam pelo `designer` desde a primeira versão. Ele aplica `references/direcao-visual.md` para o gosto, sem quebrar tokens, primitivos e regras do repositório.
4. Todo elemento que muda de estado tem `transition` por token, nunca `transition: all`, com `prefers-reduced-motion` respeitado.
5. Erro de formulário aparece por campo, em tempo real, sem mexer no layout; nunca mensagem genérica quando o campo é conhecido. Todo campo de valor (dinheiro, CPF, CNPJ, telefone, data, porcentagem) se formata sozinho enquanto a pessoa digita, para ela pensar o mínimo.
6. Nada de controle nativo do navegador (`select`, `input date`, `table`) à mostra: componente próprio.
7. Nada pisca: nunca recriar o que já está na tela por causa de atualização de estado (reconciliar por chave), animação de entrada só quando o item chega de verdade, rótulo nunca cai em "padrão" por falta de dado momentâneo, controle mexido pelo usuário mostra o novo valor na hora. Provar com medição (elementos substituídos por segundo = 0 no que não mudou).
8. Dado que vem do servidor é lido com TanStack Query (chave por recurso, revalidação e invalidação pelos eventos de tempo real), atrás de uma fronteira de dados única que usa o cliente tipado do contrato; a tela nunca chama `fetch` à mão nem guarda cópia própria do que o servidor já entrega.
9. Antes de entregar tela nova de lista, sidebar ou barra, e toda animação, faça a auditoria de `references/poluicao-visual.md` e a revisão de `references/assistir-animacao.md`; defeito achado é corrigido e capturado de novo antes de entregar.
10. Listagem de registros tem tabela e cards, com tabela por padrão; se a linha não cabe inteira no contêiner, são cards, sem rolagem lateral.
11. Tela vazia fica no centro dos dois eixos, com peça própria e a ação dentro dela. O estilo é escolha da pessoa: na primeira vez no projeto, mostre 5 direções visuais em uma página e espere a escolha antes de aplicar; busca, filtro, ordenação e exportar só existem quando há registro.
12. Barra de rolagem é sempre a do design system, nas duas direções; em todo modal só o corpo rola, e o cabeçalho nunca some.
13. Trocar de página ou de aba tem passagem curta, com o marcador da aba andando até a escolhida; o que foi clicado aparece selecionado na hora.
14. Em todo calendário, clicar no mês escolhe o mês e clicar no ano escolhe o ano.
15. Nenhum formulário é um campo solto na página. Antes de desenhar, decida se ele mora em diálogo (curto), em painel lateral (médio, com a tela à vista), no lugar (mais um item de uma série) ou em página própria (longo); em todos há título, rótulo e botões à vista.
16. Animação de entrada decorativa roda só na primeira vez que é vista; volta apenas quando a página recarrega ou o navegador reabre.
17. Todo app ou site com páginas dentro de páginas, com barra lateral ou sem ela, tem migalhas em toda página do segundo nível em diante: o caminho do dado, cada nível um link, o mesmo primitivo em todas.
18. Coluna de tabela nunca fica em branco: toda célula diz o seu valor, inclusive o caso normal.
19. Sistema com dado de vários clientes, projetos ou espaços decide no começo se tem seletor de contexto (`references/contexto-e-escopo.md`); lista de registros que cresce nunca mora na barra lateral.
20. Toda tela nova responde "como a pessoa descobre que isto existe e o que fazer aqui" sem depender de quem a fez; app interno ou de equipe decide no começo o primeiro uso, os primeiros passos por papel e a ajuda dentro do app (`references/primeiro-uso-e-ajuda.md`).
21. Nada do que a pessoa digita se perde: todo formulário e texto longo guarda rascunho no navegador (sem internet) e na conta (com internet), e envio sem conexão espera a conexão voltar sem duplicar (`references/rascunhos.md`).
22. Todo e-mail que o sistema manda nasce com o design system do app e muito bem-acabado, em qualquer fase (MVP e teste inclusive): logo em imagem, cores, fonte de título e botão do app, corpo legível, provado em captura clara, escura e no celular (`references/emails.md`).
23. Foto de pessoa e logo de empresa são tratadas pelo app antes de aparecer (`th-fotos`): a pessoa manda a imagem como tem, e a tela não oferece recorte nem pede proporção, formato ou tamanho.
24. Tela nova ou alterada é fotografada no computador, no tablet e no celular, claro e escuro, e conferida pelas 25 regras de `references/refino-visual.md` antes de entregar. Ler o código não prova a tela.
