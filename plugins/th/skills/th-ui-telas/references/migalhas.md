# Migalhas (breadcrumbs): onde estou e como subo

A barra lateral (ou o menu do topo) mostra as áreas; a migalha mostra o caminho dentro da área. Todo app ou site com páginas dentro de páginas tem migalha desde a primeira versão, com barra lateral ou sem ela: sem a migalha, quem abriu um registro por link, busca ou aviso não sabe onde caiu nem como subir um nível. Sem barra lateral ela faz ainda mais falta, porque é o único mapa do caminho.

## Quando aparece

- **A partir do segundo nível:** registro aberto em página própria, subpágina de um registro, relatório dentro de uma área. Fica sempre no mesmo lugar, na linha acima do título, alinhada à margem do conteúdo.
- **Página de primeiro nível não tem:** repetiria o título e o item marcado na barra lateral. O título fica na mesma altura com e sem migalha, ou a diferença é deliberada e igual em todas as telas.
- **Área de páginas irmãs em abas não tem:** quando as irmãs já estão em abas sobre o conteúdo, as abas dizem onde se está e mostram as vizinhas, e o título nomeia a área. A migalha só repetiria, e o nível da área levaria à primeira aba. Página que fica abaixo de uma aba (um registro aberto a partir dela) volta a ter migalha.
- **O que a migalha diz sai do cabeçalho:** registro pai, cliente ou área escritos ao lado ou abaixo do título passam a ser repetição quando a migalha entra. Tire-os no mesmo trabalho e deixe no cabeçalho só o que a migalha não diz (situação, saldo, ações).
- **Painel ou diálogo sobre a página não muda a migalha** da página de trás. Painel que também abre como página própria ganha a migalha nessa página.

## O que contém

- **O caminho do dado, não o histórico de cliques:** área, registro pai, página atual. É o mesmo para todos que abrem aquele endereço. Histórico é o botão de voltar do navegador.
- **Cada nível é um link de verdade** (abre em nova aba, tem foco, busca antecipada), com o mesmo nome da barra lateral e do título daquela página. O último é a página atual: texto, sem link, com `aria-current="page"`.
- **Só o que a pessoa pode abrir vira link.** Nível sem permissão aparece como texto ou some; nunca leva a uma recusa.
- **Trocar de irmão sem subir:** quando o nível tem irmãos que se visitam em sequência (projetos, clientes, relatórios), o separador ou uma seta ao lado do nome abre a lista deles, com busca se forem muitos e o atual marcado. O clique no nome continua subindo para ele.
- **Volta ao estado em que estava:** subir para uma lista devolve filtro, ordem e posição de rolagem.

## Como se comporta

- **Uma linha só, sempre.** Nome longo corta com reticências e mostra o inteiro na dica. Sem espaço para todos, os níveis do meio viram um botão de reticências que abre um menu com eles; o primeiro e o atual ficam.
- **No celular** fica só o nível acima, com uma seta de voltar e o nome dele, em alvo de 44 px. É link para o pai, não para o histórico.
- **Discreta:** texto pequeno e suave, separador leve, o atual um pouco mais forte. Ícone só no primeiro nível, o mesmo da barra lateral, e só se ajudar. Nunca concorre com o título.
- **Ao vivo e sem piscar:** renomear um registro muda a migalha na hora, para todos. Enquanto o nome carrega, o lugar dele fica reservado; nunca aparece um id nem um texto provisório que troca.
- **A barra lateral concorda:** o item marcado é o primeiro nível da migalha.
- Marcação: `nav` com `aria-label` próprio e lista ordenada; separador fora da leitura.

## Como se constrói

Um primitivo só (`Breadcrumbs.Root`, `Breadcrumbs.Item`), usado pelo cabeçalho de página, e o caminho de cada rota declarado num lugar só, a partir da mesma lista de telas que alimenta a barra lateral e a busca. Página nova declara o pai e a migalha nasce pronta; nenhuma tela monta o caminho à mão.

## Conferência

Abra por endereço direto cada página de segundo nível em diante, em 1440, 768 e 390 px, com nome curto e enorme: dá para dizer onde está e subir com um clique? Uma linha, sem rolagem lateral, teclado completo. Página de segundo nível sem migalha é **should-fix**; nível que leva a uma recusa ou caminho que muda conforme de onde se veio é **must-fix**.
