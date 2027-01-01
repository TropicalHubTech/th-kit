## CI: shards medidos, runner rápido e custo real

Cada job paga o próprio preparo (imagem, checkout, instalação, build). Multiplicar shards pode baixar o relógio e aumentar os minutos faturados; trocar de runner pode baixar os dois. A regra é a mesma: medir antes e depois, olhando tempo de parede e minutos faturados, nunca só um deles.

### Shards e duração

- **No runner padrão do GitHub (2 vCPU), fique em 2 shards.** Só mais que isso com necessidade extrema e provada (números do último run) vai a 3. Nunca 4 ou mais nesse runner: o preparo repetido de cada job come ~1,5 a 2 min e faz os minutos faturados subirem mesmo quando o relógio cai.
- **Mais shards só com conta e evidência.** Em runner com mais CPU, cada job bem curto e worker ocioso, 4, 6 ou mais shards podem ser melhores. Antes de mudar a matriz, some `jobs × ceil(duração do job em minutos)` e converta para o crédito do runner; mostre a conta ao usuário. Se o faturado efetivo subir sem aprovação, pare e pergunte.
- **Caso medido de referência (mesmo conjunto de ~120 specs de E2E, em repo de pedido):**
  - GitHub 2 vCPU, 2 shards × 2 lotes: **9m23s** de parede e **17 min** faturados do GitHub por execução completa.
  - 6 shards no GitHub 2 vCPU: **4m22s** de parede, mas **20 min** faturados (subiu 3 min). Não compensa pelo custo.
  - 6 shards + 4 workers no Blacksmith 4 vCPU: **2m05s** de parede e **~8 min de 4 vCPU** por execução completa (5 dos 6 jobs abaixo de 1 min). Em 30 dias, ~970 min de 4 vCPU, dentro do crédito grátis. É o melhor dos dois lados.
  - Variação entre runs do mesmo CI é grande (o E2E oscilou de ~343s a ~443s em execuções seguidas). Repita ou reporte uma faixa; não venda um número exato de um único run como garantido.
- **Reduzir o tempo de CADA shard também importa.** Troque `waitForTimeout` por espera de sinal (resposta, `expect.poll`, estado da tela), funda specs que bootam o mesmo fluxo, corte timeouts longos de teste de ausência, compartilhe setup, remova reload e `goto` desnecessários e mock com atraso de segundos. Cada shard de E2E deve ficar bem abaixo de 10 min no GitHub (referência: ~5 min) e perto de 1 min em runner 4 vCPU quando der.
- **Partição por duração, não por ordem.** O script de shard versionado recebe `shard` e `count` e distribui os specs por duração usando um arquivo de timings do repo com fallback para a mediana dos conhecidos; não corte por ordem alfabética nem em fatias manuais. Atualize os timings quando specs novos aparecerem e teste o próprio script (equilíbrio e cobertura).
- **Teste novo já nasce rápido:** sem sleep fixo, um spec por fluxo (vários testes no mesmo arquivo reaproveitam o boot), dado pronto por fixture, sem espera de dezenas de segundos. Spec novo que passe de ~20 s sozinho pede justificativa.
- **Meça antes e depois** (tempo por spec e por job, do log do CI) e entregue a tabela. Não troque espera por sinal sem provar que o teste continua falhando quando a regra quebra.
- **Poda antes de otimizar.** Primeiro a auditoria que apaga o que não protege regra (`references/pruning-tests.md`), depois fundir specs e trocar espera por sinal.
- **Uma mudança por vez para medir.** Separe em PRs/branches diferentes shards, cache do navegador e troca de runner; assim cada ganho tem número próprio. Depois meça o conjunto na base real, rebaseando os seguintes a cada merge (todos mexem no workflow e no teste dele).
- **Trocar sleep por sinal pode revelar bug do app.** A espera fixa pode mascarar um debounce ou uma corrida real. Ao remover espera, reproduza a falha antes e depois (`--repeat-each` e `taskset -c 0,1`); se aparecer, ache a causa no app, não devolva a espera. Para tempo do app, `page.clock` (instalar antes do `goto`, avançar com `runFor`).
- **Cache ligado ao SHA não acerta entre commits.** Chave de cache com `github.sha` é sempre miss em push novo; não conte com isso para economizar entre execuções. Cache de navegador por versão do Playwright e SO (lockfile/versão) acerta entre commits; cache de build por hash de fonte só ajuda se os arquivos relevantes não mudarem (e confira se o artefato não fica velho por engano). Artifact de `.next` entre shards já foi medido e não compensa: o upload come o ganho.

### Custo de Actions

- **Preço oficial é a fonte, não a memória.** No GitHub-hosted Linux 2 vCPU atual, US$ 0,006/min (confira na doc oficial antes de calcular; preço muda). O que o plano inclui é **valor em dinheiro**, não cota fixa de minutos: GitHub Free e Free para organizações US$ 12/mês (~2.000 min Linux), Pro/Team US$ 18 (~3.000 min), Enterprise US$ 300 (~50.000 min). Confira o plano da org antes de dizer "3.000 min grátis".
- **Cada job do GitHub arredonda para cima em minutos** (3 min 01 s viram 4): muitos jobs curtos custam mais que um longo; conte minutos faturados, não relógio.
- **30 dias se mede com números reais.** Use `gh run list` + `/repos/<owner>/<repo>/actions/runs/<id>/jobs` (soma de `ceil(duração)` por job, ignorando run cancelado/skipped) ou a API de uso da org; confirme o período e separe workflow. Se for projetar uma mudança a partir de uma execução completa, escale só pela fração faturada que realmente roda aquele trecho (`total_30d / (min_da_execucao_completa × execuções)`), porque draft, docs e release pulam E2E; rotule como projeção "a confirmar".
- **Receita de custo de CI:** antes de otimizar, meça e ache o vilão; depois, nesta ordem:
  1. **Poda** antes de otimizar teste.
  2. **Um job só** para checagens estáticas + suíte unitária (sem job de "gate" nem job por checagem).
  3. **Vitest com `isolate: false` e `--maxWorkers=2`**, deixando num projeto isolado só os arquivos que usam mock de módulo, `stubEnv`, relógio falso ou processo próprio. Não existe `--repeat`; prove com laço e `taskset -c 0,1`.
  4. **Runner mais rápido/barato** antes de multiplicar jobs (veja Blacksmith abaixo): 4 vCPU costuma encurtar o job mais que o preço do minuto e não cria jobs novos.
  5. **Prova de árvore:** o CI do PR grava um status com o hash da árvore testada; o job da `master` compara com a árvore do merge e pula a suíte inteira quando é igual (qualquer dúvida roda tudo). Deploy lê a conclusão do CI do mesmo commit.
  6. **Filtros:** `paths-ignore` para PR só de prosa, testes lentos de script de deploy só quando o diff toca script/pacote/config, deploy em PR só com caminho filtrado, sem CI em push de branch que já tem PR.
  7. **E2E (maior custo em repositórios de pedido) tem outro dono:** não mexa sem combinar com quem já está podando specs.
- **Relatório de melhoria:** compare parede e minutos faturados por execução completa e por mês, em horas e em dólares, com antes/depois e risco. Separe o efeito de cada mudança (shard, cache, runner). Se o faturado subir, diga claramente em vez de mostrar só o relógio.
- **Armadilhas:** teste que deixa pasta em `/tmp` enche o disco (limpeza própria, por diretório literal, nunca `rm` com glob); `--exclude` não vale com projetos do Vitest (use variável de ambiente na config); depois de reestruturar workflow, rode o teste que lê o próprio workflow (`ci-workflow.test.ts`); estimativa mensal é projeção, diga "a confirmar". Repo com `homolog`: PR vai para `homolog`; promover para `master` é decisão do usuário. O GitHub Free não tem API para limite de gasto: avise para definir em Manage budgets.

### Blacksmith e outros runners

- **O que é, em uma frase:** serviço que roda os jobs do GitHub Actions em VMs dedicadas mais novas e baratas; o workflow continua Actions, muda só o `runs-on`. Para o time, é a opção drop-in padrão quando o CI passa dos minutos incluídos ou o runner 2 vCPU fica lento.
- **Preço de lista Linux x64 / min:** 2 vCPU US$ 0,004; 4 vCPU US$ 0,008; 8 vCPU US$ 0,016; 16 vCPU US$ 0,032; 32 vCPU US$ 0,064. ARM custa ~0,625× (2 vCPU US$ 0,0025; 4 US$ 0,005; 8 US$ 0,01); Windows 2×; macOS ~20×. Contra o GitHub 2 vCPU a US$ 0,006/min: o 2 vCPU do Blacksmith é mais barato; o 4 vCPU custa ~33% mais por minuto, mas tem 2× CPU e hardware mais rápido, então só compensa se o job encurtar mais que esse acréscimo (no caso medido, um job de E2E de ~2m passou para 47–82s e o total mensal caiu).
- **Crédito grátis:** 3.000 min de x64 2 vCPU por mês por organização (valem US$ 12 a preço de lista). Ele é consumido proporcionalmente ao vCPU: 4 vCPU consome 2 min de crédito por minuto (1.500 min grátis), 8 vCPU consome 4 (750 min), ARM 0,625, Windows 2, macOS 20. Flex scheduling (fila) custa 40% menos e consome crédito na mesma proporção; tempo parado na fila não é cobrado. Confira o consumo real com `blacksmith usage --since 30d --breakdown-by runner_type,repo --format table` e os SKUs/labels com `blacksmith runners catalog`.
- **Qual tamanho usar:** 4 vCPU é o ponto de partida para CI de PR. 8 vCPU raramente compensa: o preço/minuto dobra e setup (checkout, `npm ci`, build, `next start`, startup do Playwright) continua igual, então os jobs não caem na mesma proporção; só teste 8 vCPU se a medição mostrar que a maioria dos jobs cruza para uma faixa menor de cobrança (ex.: de 2 min para menos de 1 min) e o custo líquido ainda cai. 2 vCPU serve para jobs leves ou quando o objetivo é só cortar custo.
- **Ativação segura (opt-in por variável):**
  1. Instale o app do provedor na organização e confira os runners online com `gh api orgs/<org>/actions/runners`. O label inclui o Ubuntu real do runner; a doc pode mostrar uma versão e a org ter outra (ex.: `...-ubuntu-2604` em vez de `...-ubuntu-2404`), então copie o label do runner que existe, não do exemplo.
  2. Deixe o workflow com fallback: `runs-on: ${{ vars.CI_RUNNER || 'ubuntu-latest' }}` e `E2E_WORKERS: ${{ vars.CI_E2E_WORKERS || '2' }}`. Sem variável definida, nada muda e o PR valida no GitHub normal; depois do app instalado, defina `CI_RUNNER=blacksmith-4vcpu-ubuntu-<versão>` e `CI_E2E_WORKERS=4` (`gh variable set`). Rollback é remover a variável.
  3. Rode o PR no runner novo e confira o log: o job tem que cair no label certo. Meça tempo por job e minutos faturados; o primeiro run do provedor não herda cache do GitHub (ver abaixo).
  4. Migre primeiro o CI de PR, onde está o custo e a espera. Preview/deploy ficam no runner antigo até haver ganho medido; se precisar, use variável própria para eles.
- **E2E_WORKERS junto com o tamanho do runner:** 2 continua o padrão seguro em 2 vCPU; 4 em 4 vCPU com os specs já isolados por sessão e poucos specs por shard (cada browser pega poucos testes, o que também evita a exaustão do Chromium). Em 2 vCPU, 3 workers ganha só ~12% e arrisca RAM. Em 8 vCPU só aumente se RAM e CPU sobrando forem comprovadas na rodada de prova.
- **Cache do navegador:** o cache do GitHub não vai para o provedor novo; o primeiro run baixa o Chromium de novo (~5–8 s por job). Guarde `~/.cache/ms-playwright` com chave por SO + versão do Playwright (leia `node_modules/@playwright/test/package.json` no próprio job) e só rode `npx playwright install --only-shell chromium` quando o cache não bater (`if: steps.<id>.outputs.cache-hit != 'true'`). Com 6 shards isso volta a economizar ~30 s por execução; o `restore` no hit leva ~2 s.
- **Outros provedores:** compare preço por minuto, vCPU, créditos, SO/arquitetura e forma de cobrança antes de trocar; priorize quem é drop-in via `runs-on` e permite ativação por variável, para validar e voltar atrás sem editar o workflow.

### Quando o runner rápido expõe teste que passava no lento

- **Falha determinística em runner novo não é flake.** Antes de culpar o runner ou mexer no teste, reproduza e leia o trace de rede/ações. Rode a suíte E2E completa no PR da troca de runner.
- **Cache/deduplicação curta esconde releitura:** um spec que conta requisição HTTP para provar que voltar à aba relê o dado pode passar no runner lento e falhar no rápido se o evento chegar dentro do TTL de um cache em memória do app (ex.: 1 s). No rápido a consulta "revalida" resolvendo do cache, sem HTTP, e o contador não sobe. Investigue TTL/memoização/inflight no cliente e faça o teste zerar o cache pelo app, avançar relógio/expirar o TTL de forma explícita (usando a constante do app, não um número solto sem comentário) ou afirmar o estado final; não devolva sleep longo nem retry, e não dependa do runner ser lento.
- **Debounce e efeito assíncrono:** espere o sinal real (estado, consulta resolvida, indicador que sumiu); indicador que pode nem aparecer rapidamente não é sinal confiável.
- **Corrida em teste de script/processo:** quando o teste dispara drenagem/parada em segundo plano, proteja o estado com lock/idempotência e espere o resultado final; aumentar timeout de 5 s para 30 s só mascara lentidão, não resolve a corrida.
- **Corrigiu a causa?** Deixe a explicação no commit/PR e rode a suíte completa verde; não adicione retry para o teste passar.

### Branches paralelas, promoção e contrato do workflow

- **Melhoria de teste e de CI vale para as duas linhas (ex.: homolog e master).** Compare a lista de specs (`git ls-tree -r --name-only <branch> | grep spec`) e porte também podas e fixes de teste necessários para o gate estático/unit/build passar.
- **Não confunda CI atrasado com produto atrasado.** A linha de produção pode estar atrás de correções de produto da homologação; não arraste regra de produto só para calar E2E nela. Se a suíte E2E da produção falhar por defasagem conhecida e o fluxo do repo pular E2E em branch `release/*`, use o fluxo de promoção e valide o que dá (static, unit, build), registrando que E2E foi pulado; PR comum/hotfix na linha de produção que falhe em E2E por essa defasagem deve ser reportado ao usuário antes de qualquer contorno.
- **Portando CI para produção:** leve só workflow, teste do contrato e fix mínimo de teste que o gate estático/unit exige; não leve código de app. Rode build/unit na base real da linha de produção.
- **Contrato do workflow:** ao mudar shards, runner, cache, `needs` ou filtros, atualize o teste que lê o workflow (`ci-workflow.test.ts` ou equivalente) no mesmo PR e rode; ele é a trava contra regressão de configuração. PRs de CI concorrentes conflitam no mesmo arquivo/teste: empilhe em ordem, rebase os seguintes após cada merge e reexecute os checks.
- **Tempo e contagem de specs só da base real do PR.** Nunca cite tempo de CI de outra branch como estimativa; diga em qual branch foi medido.

### Anatomia do tempo e o que já foi descartado

- Cada job paga preparo além dos testes: ~1,5 a 2 min no GitHub 2 vCPU (imagem, checkout, `npm ci`, cache) e ~20 a 40 s no Blacksmith 4 vCPU com cache quente, incluindo `npm ci` e build do E2E.
- Já medidos sem ganho que valha: 2 lotes em paralelo no mesmo job (~16%, CPU-bound), build E2E compartilhado entre shards (o upload do `.next` come o ganho), mais workers com mock de estado global (ver abaixo). Trace desligado no run normal rende ~20% (roda normal sem trace; re-roda só o spec que falhou com trace). O que sobra costuma ser fluxo longo legítimo ou prova de ausência.
- No runner 4 vCPU, o static-checks com lint/typecheck/unidade caiu para ~30 s e cada shard E2E ficou em 47–82 s; é aí que 6 shards deixam de ser desperdício e passam a ser ganho.

### Checklist para repo novo ou revisão de CI

- **Portões:** um job só de estático + unitário (formatação, lint, tipos, testes, build quando aplicável) e E2E em job separado que só começa após ele; nada de job de "gate" nem de um job por checagem.
- **Gatilhos:** CI em PR e no push da linha principal, sem duplicar quando já existe PR; `paths-ignore` para prosa e mudanças que não tocam código/config.
- **E2E:** só fluxos críticos, specs sem estado global desde o primeiro, partição por duração, shards definidos pela conta de custo (2 no runner padrão; mais só com runner mais rápido e minutos faturados estáveis).
- **Caches:** gerenciador de pacotes, Chromium por versão do Playwright e build por hash de fonte (cobrindo todas as entradas); chave por SHA não acerta entre pushes.
- **Guardas:** teste do workflow (`ci-workflow.test.ts`) no mesmo PR; runner mais rápido opt-in por variável (`vars.CI_RUNNER || 'ubuntu-latest'` e `vars.CI_E2E_WORKERS || '2'`); budget/alerta de gasto configurado; sem CI quebrado antes do app instalado.
- **Baseline:** registre último run completo, minutos faturados por job e custo mensal; depois de qualquer mudança compare antes/depois em parede, minutos e dólares.

### Mock de E2E sem estado global: todo projeto nasce assim

- **O mock não guarda estado entre requisições de testes diferentes.** Fixture fixa é só leitura. Quando o mock precisa simular escrita (criar pedido, mudar status), o estado fica num objeto **por sessão**, escolhido por um cabeçalho (`x-e2e-session`, liberado no CORS), nunca em variável de módulo. Sem cabeçalho vale uma sessão padrão; sessões velhas expiram (teto de quantidade).
- **Um fixture de teste único** (`e2e/helpers/e2e-test.ts`) estende o `test` e põe o id da sessão (único por teste e por tentativa) em `extraHTTPHeaders` do contexto, assim o navegador, `page.request` e `request` já o levam. Todos os specs importam `test` dele, e uma regra de lint barra `test` vindo direto de `@playwright/test`. Nada de `POST /reset` compartilhado entre testes.
- **Config:** `fullyParallel: true`, `workers` por variável (`E2E_WORKERS`; padrão 2 em runner 2 vCPU, 4 em 4 vCPU só com prova de RAM/CPU e poucos specs por browser). Nunca `describe.serial`, `beforeAll` que muda estado do mock, nem variável de módulo no spec: cada teste monta o seu estado.
- **O app (Next etc.) também não pode guardar estado em memória** que o teste dependa; se guardar, o isolamento por sessão não basta.
- **Prova antes de entregar:** (1) suíte completa verde com `taskset -c 0,1` em 1, 2 e 3 workers, tabela de tempo (e 4 workers no runner 4 vCPU); (2) 3 a 4 rodadas completas verdes seguidas com o número de workers escolhido; (3) isolamento: specs que mudam o mesmo mock passam juntos e FALHAM sem o cabeçalho; (4) RAM livre amostrada durante as rodadas.
- **Teste de layout ou de classe CSS não é modelo** de spec, mesmo que passe.

### Acompanhar e reportar

- **Acompanhar o CI:** espere pelo `status` do run (`gh run view <id> --json status`), não pela listagem de checks, e reporte o tempo por job em horário de Brasília (começo e fim) e o total de parede.
- **Nunca crie teste flaky (instável: passa e falha sem mudar o código).** Nada de `waitForTimeout`/sleep como sincronização; espere sinal real; antes de clicar, espere o elemento estável; nenhuma dependência de relógio real, ordem entre testes, estado global, porta fixa ou dado deixado por outro teste; sem depender de CPU: passe com a máquina saturada (`taskset -c 0`) e repetido (`--repeat-each=5`). Teste que falhou uma vez sem causa no código é investigado até achar a causa; não se reexecuta para "passar", não se adiciona retry nem sleep. Sem causa achada, remova e documente o motivo. Spec em área com histórico de instabilidade é revisado por isso no PR (should-fix, must-fix se já falhou em CI).
- Repasse esta regra no briefing de todo subagente que mexe em CI ou em E2E.
