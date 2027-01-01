# Poluição visual: menos na tela, tudo ainda alcançável

Informação não precisa estar sempre visível: precisa ser **fácil de achar quando importa**.

Esta referência complementa o índice `th-ui-screens` (como construir). Aqui está **o que mostrar**. Rode a auditoria da seção 4 em toda tela nova de lista, sidebar ou barra, antes de chamar o `designer` e depois, na captura dele.

## 1. Princípios (com o porquê)

1. **Todo elemento extra compete com os relevantes.** Cada unidade de informação disputa atenção com as que importam (NN/g, heurística 8, minimalismo). Minimalismo aqui não é moda: é cortar ruído sem cortar o que a tarefa precisa. Tela vazia demais também reprova.
2. **Carga extrínseca é custo puro.** O que não ajuda a entender nem a decidir só gasta memória de trabalho (Sweller; NN/g, carga cognitiva). Texto repetido e decoração entram aí.
3. **Mais opções, decisão mais lenta (Lei de Hick).** Cada chip, ícone e botão visível numa linha é uma opção a mais para o olho processar. Reduza o que está visível e sugira o caminho provável.
4. **Memória de trabalho é curta (Lei de Miller, heurística, não número mágico).** Não exija comparar 6 sinais por linha. Agrupe e resuma.
5. **Clutter é perceptual e mensurável.** Quanto mais variação de cor, contraste e orientação, mais difícil algo novo chamar atenção (Rosenholtz, feature congestion). Se tudo grita, o sinal importante some. Menos variedade de cor e peso torna o raro visível.
6. **Hierarquia vem de tamanho, peso e cor de texto, não de caixas e bordas** (Refactoring UI). Borda é último recurso para separar; espaço e fundo sutil fazem o mesmo com menos ruído.
7. **Proximidade agrupa mais forte que cor ou forma; região comum (borda ou fundo) agrupa mais forte que proximidade** (NN/g, Gestalt). Use espaço para agrupar por padrão. Caixas em excesso viram o próprio ruído.
8. **Navegação e orientação recuam; o conteúdo da tarefa fica em foco.** Linear fez isso em 2024 e 2026: ícones menores, texto inativo apagado, menos separadores, mais respiro vertical.
9. **Tinta que não carrega dado é suspeita (Tufte, data-ink ratio).** Apague a tinta sem dado e a tinta redundante, com bom senso: algo que organiza continua.
10. **Alerta em tudo vira alerta em nada.** Em sistemas clínicos, a maioria dos alertas é ignorada (taxas de override de 46% a 96% em revisões). Indicador que está sempre aceso deixa de ser lido. Reserve badge e cor de alerta para o que exige ação.
11. **Esconder tem preço.** Progressive disclosure funciona com no máximo 2 níveis, rótulos claros e escolha do que é "principal" por uso real, não por palpite (NN/g). Esconder o que se precisa o tempo todo é erro.

## 2. Orçamento de ruído (valores padrão; desvio exige motivo escrito)

**Por linha de lista ou sidebar (item de sessão, ticket, arquivo):**
- Máx. **3 elementos visíveis em repouso**: um identificador principal (título), no máx. um metadado secundário e **um** sinal de estado. Ações só em hover ou foco.
- **1 sinal de estado por linha**, escolhido por prioridade (erro > precisa de você > rodando > ocioso). Nunca dois chips de estado juntos.
- **Estado normal não mostra nada.** Só o desvio aparece (erro, aguardando você, não lido).
- Metadado que muda toda hora (tempo decorrido, tokens, custo) fica fora da linha: vai para tooltip, painel de detalhe ou palette.
- **Nenhum rótulo que repete o contexto.** Se a seção já se chama "Terminal", a linha não diz "Terminal". Se o grupo é o cliente, a linha não repete o cliente.
- Ícone só se identifica ou diferencia de verdade. Ícone decorativo sai.

**Por tela, barra ou painel:**
- Máx. **2 níveis de ênfase** em repouso (principal e secundário) mais um nível "apagado" para apoio. Um terceiro nível exige justificativa.
- Máx. **2 pesos de fonte** e **3 tamanhos de texto** por componente.
- **Cor só para significado** (estado, perigo, seleção). Fora isso, escala de cinza do tema mais **uma** cor de destaque. Máx. 1 cor semântica visível por linha.
- **Bordas só quando agrupam** ou indicam foco. Entre itens irmãos, use espaço. Separador entre grupos já existe? Não adicione outro.
- **Badge numérico só no que pede ação** e some ao zerar. Nunca contador em tudo.
- Seções da sidebar: máx. ~5 visíveis abertas; o resto colapsado com um resumo ("3 em andamento").
- Ações visíveis em repouso por linha: **0** (ou 1, se for o clique principal já óbvio).
- **Um elemento domina a tela,** e há no máximo **um botão cheio** (primário) à vista; as outras ações são contorno ou texto. Diálogo aberto conta como tela própria.
- **Cada fato aparece uma vez na página.** O que o título, a migalha ou o resumo já diz não volta no card, na linha nem no rodapé.
- **Selo (badge) só na exceção.** Caso normal e metadado comum são texto simples, também na célula de tabela que precisa dizer o seu valor. Situação e categoria com marcador próprio seguem `statuses-and-queues.md`.

## 3. Técnicas de "não mostrar tudo"

Ordem de preferência: **eliminar, depois resumir, depois esconder atrás de gesto, depois mover para outro lugar.**

| Técnica | Quando | Cuidado |
|---|---|---|
| **Estado só quando ocorre** | Erro, aguardando, não lido | Ausência de sinal significa "normal"; documente isso no tooltip da legenda |
| **Hover e foco** | Ações da linha, metadado secundário | Precisa aparecer também no foco por teclado e ter alternativa no toque; nunca a única via para o essencial |
| **Resumo + detalhe sob demanda** | Linha curta, painel lateral ou popover com tudo | Máx. 2 níveis; o resumo diz o que há no detalhe |
| **Contador no lugar de lista** | "4 sessões" em vez de 4 linhas num grupo colapsado | O contador deve levar ao detalhe com um clique |
| **Agrupar e colapsar** | Por cliente, ticket, estado | Lembrar o estado aberto/fechado; grupo com alerta mostra o alerta no cabeçalho |
| **Seção que só aparece com conteúdo** | Fixados, recentes, arquivados | Seção vazia some |
| **Painel de detalhe** | Tempo, tokens, branch, custo, histórico | Fica ao lado da seleção, não dentro de cada linha |
| **Busca e command palette** | Ação rara, navegação longa, troca de sessão | Mostre o atalho na dica, não um botão permanente |
| **Atalhos de teclado** | Ações frequentes do usuário avançado | Descoberta por tooltip e palette |
| **Padrões inteligentes** | Ordenar por relevância (precisa de você primeiro) | Não crie mais controles de ordenação visíveis |
| **Truncar com reticências** | Nome longo | Nome completo no tooltip |

Regra de ouro: toda informação escondida precisa de **um caminho previsível** para chegar a ela (hover, clique, busca, atalho). Se não houver caminho, não esconda: elimine ou mostre.

## 4. Auditoria passo a passo

1. **Inventário.** Liste todo elemento de uma linha típica e de uma linha extrema (nome longo, erro, 50 itens). Conte: texto, ícones, chips, badges, botões, separadores, bordas.
2. **Pergunta de remoção, elemento por elemento:** "se eu tirar isto, alguém perde uma decisão ou uma ação?" Se não, remova. Se sim: "precisa estar sempre visível, ou só quando ocorre, ou só sob demanda?"
3. **Classifique** cada elemento que sobrou: **decide agora** (fica), **confirma depois** (hover ou detalhe), **raro** (palette ou menu), **repetido** (elimine).
4. **Teste do olhar de 3 segundos.** Olhe a captura por 3 s, desvie e responda: o que exige minha atenção agora? Qual item é o ativo? Se não responde sem procurar, há ruído. Faça também com a tela desfocada (blur forte): a hierarquia ainda aparece?
5. **Contagem.** Cores distintas (exceto cinzas do tema), pesos, tamanhos de fonte, tipos de borda, sinais por linha. Compare com o orçamento da seção 2.
6. **Teste de estado cheio.** Rode a captura com o caso mais pesado (todas as sessões ativas, erro em várias, nomes longos). Ruído aparece onde há volume.
7. **Teste do alerta.** Se 3 ou mais itens visíveis chamam atenção ao mesmo tempo, nenhum chama: reduza.
8. **O que sai da tela sai inteiro.** Junto com o elemento, tire o que só existia para ele: componente, estilo, mensagem, consulta, campo da resposta. E leve a mesma decisão às telas irmãs, para a limpeza não criar duas aparências.
9. **Corrija e meça de novo.** Não entregue lista de "imperfeições restantes". Repita 4 e 5 depois do ajuste.

Resumo da auditoria vai na entrega como tabela `elemento | decisão (fica, hover, detalhe, removido) | motivo`.

## 5. Antipadrões comuns em sidebars e listas de sessões

- **Vários chips de estado na mesma linha** ("rodando", "aguardando", "novo"). Um sinal só.
- **Rótulo repetido em toda linha** ("Terminal", "Sessão", nome do cliente já presente no grupo).
- **Tempo + tokens + branch + estado na mesma linha.** Dado de detalhe em lugar de varredura. Mova para o painel ou tooltip.
- **Ícone decorativo** ao lado de cada item sem diferenciar nada.
- **Separador duplicado**: borda da seção mais linha entre itens mais título com sublinhado.
- **Contador em tudo**: número em grupo, em seção, em aba. Só onde pede ação.
- **Ação em toda linha em repouso** (fechar, mais, fixar). Mostrar no hover e foco.
- **Cor para decorar** (cada cliente com uma cor, estado com 5 tons). Cor é significado.
- **Tudo em negrito ou todos os tamanhos diferentes.** Sem contraste de ênfase, nada se destaca.
- **Caixa dentro de caixa** (card na sidebar dentro de seção em caixa).
- **Filete colorido na borda esquerda** de card, aviso ou citação. Estado se diz com ícone e texto; seleção, com o fundo.
- **Faísca, varinha ou brilho para dizer "IA"**, halo e ponto pulsante de enfeite. O ícone diz o que a ação faz.
- **Texto de ajuda permanente** onde um tooltip serviria.
- **Seção vazia ou estado "nenhum" ocupando espaço fixo.**
- **Esconder o essencial** atrás de hover, sem alternativa de teclado ou toque (o oposto do erro, igualmente proibido).

## 6. Checklist final (todos "sim" antes de entregar)

- [ ] Linha em repouso tem no máx. 3 elementos e 1 sinal de estado?
- [ ] Estado normal é silencioso; só o desvio aparece?
- [ ] Nenhum rótulo repete o contexto (seção, grupo, cliente)?
- [ ] No máx. 2 níveis de ênfase, 2 pesos, 3 tamanhos?
- [ ] Cor só para significado; no máx. 1 cor semântica por linha?
- [ ] Borda só onde agrupa; separação por espaço nos demais casos?
- [ ] Badge e contador só onde pedem ação, e somem ao zerar?
- [ ] Um elemento domina, com no máx. um botão cheio à vista, e nenhum fato se repete na página?
- [ ] Tudo que foi escondido tem caminho claro (hover e foco, clique, busca, atalho)?
- [ ] O teste de 3 segundos e a captura em estado cheio passaram?
- [ ] Tabela da auditoria anexada na entrega?
