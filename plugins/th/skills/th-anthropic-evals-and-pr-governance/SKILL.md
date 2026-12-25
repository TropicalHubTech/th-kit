---
name: th-anthropic-evals-and-pr-governance
description: Decide quais práticas de qualidade de IA e de PR valem em cada repositório (perfil gravado no AGENTS.md) e ensina a aplicá-las - gravação da execução do agente, eval e hillclimbing, medição por desfecho, aprovação de PR por risco, PR Steward e calibração do REVIEW.md com /eval-builder. Use ao criar projeto com IA, quando o AGENTS.md tiver a seção "Perfil de qualidade" e a tarefa tocar nela, quando um aviso disser que a seção falta, ao modelar workflow ou agente, ajustar prompt, modelo, esforço ou custo de IA, ou desenhar review e aprovação. Não use em projeto cujo perfil desliga a prática. Claude Code só convida a pessoa a digitar /claude-api e /eval-builder; Grok e Codex aplicam o método sem esses comandos.
---

# Evals, hillclimbing e governança de PR

Leia esta skill antes de modelar workflow ou agente, de ajustar prompt, custo, `model` ou `effort`, de escrever `REVIEW.md`, ou de desenhar quem aprova um PR. Os comandos com `/` citados aqui são do prompt interativo do Claude Code. Nenhum agente os dispara pelo bash.

## 1. O que vale neste repositório

Nem todo projeto precisa de tudo. Quem decide é o critério abaixo, uma vez, e a decisão fica escrita no repositório, para ninguém esquecer nem aplicar onde não cabe.

**Primeiro passo, sempre:** procure a seção `Perfil de qualidade` no `AGENTS.md`. Existe: siga o que ela diz, leia aqui só as partes ligadas e ignore as desligadas. Não existe: confira cada critério no próprio repositório (dependências, histórico do Git, PRs), grave a seção e siga.

| Prática | Ligue quando | Como conferir | Onde está |
|---|---|---|---|
| `trace` | O produto chama modelo de IA em execução | Dependência de SDK de IA em código que vai ao ar | seção 2, último parágrafo |
| `outcomes` | O projeto está em uso por alguém | Há produção ou homologação com chamados, bugs ou reverts | seção 3, primeiro e último parágrafos |
| `evals` | `trace` ligado e já há casos reais da tarefa | Cerca de 10 casos reais ou mais, com resposta certa conhecida | seção 2 |
| `review-calibration` | O código entra por PR e há bugs passados para medir | 20 PRs que introduziram bug e 20 saudáveis no histórico | seção 4 |
| `approval-policy` | Aprovar virou gargalo | PRs de baixo risco parados esperando pessoa, de forma recorrente, com vários autores | seção 3 |
| `pr-steward` | Conflito e fila de merge tomam tempo da equipe | Vários PRs abertos ao mesmo tempo na mesma branch, toda semana | seção 3 |

- Projeto sem IA em execução e sem uso real: perfil todo desligado. Escreva assim mesmo, em uma linha, e siga a vida.
- IA só como ferramenta de quem desenvolve não liga `trace` nem `evals`.
- Projeto novo com IA: `trace` nasce junto com a primeira chamada ao modelo. Incluir depois custa caro e perde o histórico.
- Na dúvida, desligado. Prática ligada sem dado que a alimente é burocracia.

Formato da seção, com uma linha por prática e o fato que justifica:

```markdown
## Perfil de qualidade

Método: skill `th-anthropic-evals-and-pr-governance`.

| Prática | Estado | Motivo | Rever quando |
|---|---|---|---|
| trace | ligado | <fato do repositório> | |
| evals | aguardando | <o que falta> | <condição objetiva> |
| review-calibration | desligado | <fato do repositório> | <condição objetiva> |
```

`Estado` é `ligado`, `aguardando` (vale, mas falta o dado) ou `desligado`. Prática `ligado` entra na definição de pronto: mudança que cria etapa de agente sem gravar a execução está incompleta, e mudança de prompt, modelo ou esforço com `evals` ligado só entra com a nota de antes e depois. Quando a condição de `Rever quando` acontecer, atualize a linha na mesma entrega. Só mude o perfil com fato novo.

## 2. Eval e hillclimbing

Um eval bom espelha produção. A fonte, nesta ordem, é transcrição real, ticket ou bug real, casos escritos à mão por quem sabe dizer por que são difíceis, e só então caso sintético ancorado em exemplo real. Caso escolhido só porque o modelo de hoje falha nele é amostragem do vale desse modelo (`adversarial sampling`): não entra. Tráfego de usuário sozinho tende ao fácil; não use só isso.

O sinal tem que ter headroom e pouca variância. Modelo mais forte e `effort` maior pontuam melhor. O topo, no esforço máximo, fica bem abaixo de 95–100%, salvo quando o objetivo é só cortar custo ou latência mantendo paridade. Tarefa que falha em toda rodada, qualquer que seja o número de repetições, é tarefa impossível ou ambígua, não headroom. Dois especialistas do domínio chegam ao mesmo veredito, e o grader só cobra o que a tarefa declara. Variância alta vem de tarefa ambígua, grader instável, `effort` inconsistente ou estado residual (arquivo, histórico git) que entrega a resposta. Cada rodada começa limpa.

Grader, do mais barato que caiba:

- Saída fechada (schema, rótulo de um conjunto fixo, teste que passa): verificação programática.
- Saída aberta: um modelo juiz diferente do modelo testado. A rubrica é checklist binário de afirmações verificáveis (sim ou não). Escala de 1 a 5 não entra. Se houver baseline, o juiz lê as duas saídas em ordem aleatória, sem saber qual é o baseline, e escolhe a melhor.
- Antes de confiar no grader, rode-o duas vezes na mesma saída. Veredito que muda é grader ruim. Separe também timeout, erro de API e resposta cortada: isso é infra, não variância do modelo.
- Baseline já em cerca de 95% ou mais: o hillclimb busca custo ou latência com paridade, não mais qualidade.

Hillclimbing mexe numa superfície barata e atribuível: prompt de sistema, skill, descrição de tool, `model` e `effort`. Harness aberto, com código demais por rodada, não é essa superfície. Um objetivo forte, mesmo com eval saturado, é baixar custo mantendo paridade. Exemplo do que cabe testar: um modelo menor em `low effort`, com prompt limpo, contra um modelo forte em `high effort`.

Proteção contra overfitting:

- Divida os casos em train (visível, para achar a causa) e held-out test (oculto, cerca de um terço). O agente que sobe o eval não lê o test.
- Uma mudança estrutural por rodada, na raiz da falha, não um retoque de frase. Se train sobe e test fica parado ou cai, reverta na hora. Regressão também reverte. Mantenha só o que sobe nos dois.
- Nunca cole transcrição bruta de falha dentro do prompt. O gabarito fica estruturalmente fora do alcance do agente.
- Antes da primeira rodada, o ruído do eval (o quanto a nota mexe só por acaso) tem que ser menor do que o menor ganho que valeria a mudança. Se não for, peça mais repetições ou mais casos.
- Duas ou três rodadas sem ganho: pare de editar. Agrupe as falhas restantes do train por causa raiz. Aí aparecem caso ambíguo, erro do grader e variância. Só falha legítima volta para outra rodada.
- No fim, o código fica na versão que foi melhor no test para o objetivo pedido. Ganho dentro do ruído não se adota.

App de agente ou workflow grava, em toda execução, um trace estruturado: entrada, contexto, chamadas de tool, saída, tokens, latência e desfecho. Esse registro é a fonte do dataset. Log de evento e span de telemetria não o substituem quando não guardam a chamada nem o conteúdo. Segredo não entra. Dado de um cliente não vai para o eval de outro.

## 3. Code review, aprovação por risco e PR Steward

Calibre revisor e classificador com desfecho real, não com opinião de review. A fonte é incidente com impacto, issue pública recorrente, revert, fix-forward, bug reaberto e falha de canary. Comentário de review é subjetivo e incompleto: não vira gabarito. O revisor aponta o problema importante e o padrão, não cada repetição, e não reabre o que já foi resolvido. Rodada seguinte olha o que mudou.

Política em camadas. Existe uma política padrão. Projeto, cliente ou pasta podem sobrescrever. A política central continua valendo por cima do processo: mudança de política ou de classificador segue o mesmo caminho em todo lugar. Break-glass existe para resposta a incidente e só afrouxa o que a política declarar. Classificador cross-cutting único, igual para produtos diferentes, fica ou frouxo ou rígido demais: a sobrescrita por produto é o caminho.

Risco alto, sempre com pessoa: credencial e cofre, autenticação, billing, dado sensível ou de produção, e o caminho crítico de startup. Isole o startup e os módulos críticos no desenho, para o resto do código não herdar esse raio. O que não toca isso pode descer de pessoa, com sinal verde e um monitor que dispara se a métrica de desfecho sair do trilho. Conformidade que exige pessoa continua exigindo.

Reaprovação por intenção. Aprovação humana que pede ajuste pontual não se repete a cada push. Os commits novos precisam manter a intenção e o escopo e não podem acrescentar risco. Mudou o escopo ou o risco, a aprovação humana volta.

PR Steward prepara. Ele resolve conflito de merge, corrige teste quebrado e, se a branch alvo está quebrada, espera ela ser consertada antes de atualizar as outras. É proibido, na estrutura (sem ferramenta, sem permissão), de aprovar ou de fazer merge.

Outer loop, todo dia: revert, incidente, regressão nos baselines de eval e os outros desfechos acima. Isso recalibra o classificador. Confiança da equipe cresce com esse laço, não com o anúncio da política.

## 4. Calibração do REVIEW.md

Monte o conjunto a partir do Git: PRs que introduziram bug depois corrigido ou revertido, e PRs saudáveis. Meta: pelo menos 20 com bug e 20 saudáveis. Cerca de um terço fica retido e oculto. Nesse terço só se vê a nota agregada, para a regra não ser escrita em cima dos bugs que ela já viu.

Meça sempre os dois:

- Recall: quantos bugs reais conhecidos o review marcou como importantes (na maioria das rodadas daquele PR).
- Noise: quantos comentários desnecessários saíram em PRs saudáveis. Comentário que a pessoa marcar como bug real não conta como ruído.

Antes de mudar o `REVIEW.md` da raiz, rode o eval duas vezes sem mudar nada, para ver a variação natural. Mantenha modelo, conjunto e atualização automática iguais entre as rodadas. Uma regra nova só fica se o ganho passar dessa variação. Senão, tire. O arquivo vale na branch padrão: o review gerenciado lê o mesmo arquivo.

Classificador de aprovação se testa à parte, com a resposta esperada dita por pessoa para cada PR antigo, e de novo depois de ajustar o classificador. A saída do classificador precisa ser do tipo critério ou ordinal para esse teste existir.

## 5. O que cada agente faz

Claude Code tem os comandos nativos. Não tente rodá-los pelo bash: a pessoa digita no prompt, confirma, e o uso conta na franquia. Quando o momento chegar, convide em uma frase, com o ganho daquele passo:

- `/claude-api build-eval`: já há trace, ticket ou caso para uma suíte no repositório. Se o comando não existir, a pessoa atualiza o Claude Code antes (`claude update`, também no terminal dela, não pelo agente).
- `/claude-api hillclimb`: já há eval validado e o objetivo é subir acerto ou cortar token, em prompt, skill, descrição de tool, `model` e `effort`, com o test oculto.
- `/eval-builder`: calibrar o `REVIEW.md` contra bugs passados do Git. `/eval-builder classifier <nome>`: testar um classificador de risco. Pré-requisitos: Claude Code v2.1.346 ou mais novo, assinatura ativa, sem `ANTHROPIC_API_KEY` no ambiente dessa sessão, telemetria ligada, e modelo da sessão diferente de Opus 5 (por exemplo Opus 5.6). Histórico git completo, com correção ou revert. Organização com HIPAA ligado não tem o comando. No Windows nativo, o review pede Git Bash.

Grok, Codex e qualquer outro agente não têm `/claude-api` nem `/eval-builder`. Não invente esses comandos e não diga que vai rodá-los. Aplique esta skill no código e na documentação: trace limpo, grader programático ou rubrica binária com train e test, `REVIEW.md` de alto recall e baixo noise, política em camadas e um PR Steward sem aprovar e sem merge.
