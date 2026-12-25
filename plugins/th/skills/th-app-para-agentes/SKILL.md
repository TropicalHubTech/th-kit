---
name: th-app-para-agentes
description: Regra da Tropical Hub para todo app interno nascer pronto para agentes - um servidor MCP e uma CLI sobre a mesma API, com a chave de uma pessoa e as permissões dela, uma única declaração por operação de onde saem a ferramenta, o comando e a documentação, um lugar fixo para o agente consultar como usar cada coisa, e a obrigação de toda funcionalidade nova entrar no MCP, na CLI ou nos dois no mesmo trabalho, para nunca ficarem atrás do app. Use ao criar app interno, ao criar ou mudar funcionalidade de app interno, ao escrever ferramenta MCP, comando de CLI ou a documentação para agentes, e ao revisar se um app interno ficou dependente da tela.
---

# App interno pronto para agentes

No time, quem mais usa um app interno é um agente trabalhando para uma pessoa. Cada coisa que só dá para fazer clicando é trabalho que o agente não faz. Por isso todo app interno nasce com dois acessos além da tela, e os dois crescem junto com ele. App de cliente só leva isto quando o cliente pedir.

## Os dois acessos

- **MCP:** para o agente que conversa com a pessoa (Claude, Codex, Grok e o que vier). Ferramentas de ler e de fazer, com descrição que diz quando usar, o que precisa e o que devolve.
- **CLI:** o comando sempre se chama `th-<nome do app>` (por exemplo `th-ops`), para todas as CLIs da casa se acharem juntas e não colidirem com outro programa. Serve ao terminal, a scripts e a lotes. Também é o caminho para o que não cabe numa conversa: importar ou exportar arquivo, rodar em lote, encadear com outros comandos, rodar agendado.
- **Os dois falam com a mesma API e as mesmas regras da tela.** Nenhum acesso tem atalho para o banco nem regra própria: permissão, validação, tempo real, auditoria e limites são os mesmos, e a ação feita pelo agente aparece ao vivo para quem está olhando.
- **Entram em nome de uma pessoa,** pela conta dela (OAuth) ou por uma chave criada por ela no app, e só podem o que ela pode. Nunca chave de sistema com tudo liberado, nunca cookie de navegador. Chave e conexão se revogam na tela, e o que fizeram fica registrado com o nome da pessoa.

## Qualquer assistente, qualquer lugar

- **Funciona com Claude, Codex e Grok,** e com o assistente que o time adotar depois, seja qual for o lugar em que a pessoa o usa: a web, o app de desktop ou a CLI do próprio fornecedor. Superfície que não consegue se conectar aparece na tela como indisponível, com o motivo, e não some.
- **Os passos de cada fornecedor saem da documentação dele,** conferida ao escrever e anotada com o link no repositório, nunca de memória: nome de menu, comando e forma de entrar mudam de uma versão para outra. O que não deu para confirmar fica de fora ou aparece como "confira no app", nunca como um nome de menu inventado.
- **Dois caminhos, cada um com o seu público e o seu lugar na tela:**
  - **Apps conectados, para quem não é técnico:** o assistente no navegador ou no app (plugins, conectores) entra com a conta da pessoa, por OAuth, sem chave. Tudo o que se explica sobre plugins e conectores fica nesta seção, e a de chaves não ensina nada disso.
  - **Chaves, para quem configura MCP e CLI:** a CLI do app, o terminal e o arquivo de configuração de cada assistente (Claude Code, Codex, Grok).
- **Conectar com o mínimo de cliques:** a seção de apps conectados tem um botão por assistente, com o logo.
  - Onde o fornecedor oferece link que abre o formulário de conector já preenchido, o botão usa esse link, com o nome da conexão e o endereço daquele ambiente codificados na URL. Hoje o Claude oferece (`claude.ai/customize/connectors?modal=add-custom-connector&connectorName=…&connectorUrl=…`). A pessoa só confirma no assistente, vincula e clica em Permitir no app.
  - Onde não há esse link, o botão copia o endereço e abre a página de plugins do fornecedor, mostrando dois ou três passos curtos.
  - Ao voltar ao app, a conexão já aparece ao vivo na lista, com um aviso de que foi conectada.
  - No localhost o botão não aparece, porque o assistente na nuvem não alcança a máquina da pessoa.
- **A conexão pela conta** aparece em apps conectados, se desfaz ali e cai na hora quando a pessoa é desativada. A pessoa escolhe só ler ou ler e escrever na página de permissão.
- **O app conhece o cliente oficial de cada assistente:** os endereços exatos do documento de cliente (CIMD) que cada fornecedor usa ficam numa lista, conferidos ao ler o documento, para o app aparecer como verificado e com o logo. Documento de cliente que lista um tipo de concessão que o servidor não oferece é aceito, e esse tipo é ignorado. O registro automático (DCR) continua aceito, e o app que entra por ele aparece como não verificado.
- **Erro de conexão é página, nunca JSON:** quando o pedido de autorização não pode voltar ao assistente (app não reconhecido, endereço de retorno recusado), a pessoa vê uma página com a marca. Ela diz, em palavras simples, que a conexão não deu certo, por quê, e o que fazer. O código técnico fica, no máximo, numa linha pequena para o suporte.

## Apresentação profissional

O servidor MCP é a cara do app dentro do assistente. Ele se apresenta com o mesmo cuidado da tela.

- **Identidade completa:** o servidor manda nome técnico, título legível, versão, descrição curta, site e ícones, com todos os campos de apresentação que a versão do protocolo oferece, conferidos na especificação. O cliente antigo recebe só o que a versão dele entende.
- **Ícone da marca, nunca redesenhado:** sai dos arquivos oficiais, quadrado e legível em tamanho pequeno, nas versões clara e escura e em mais de um tamanho. Fica num endereço público estável que passa pelo código de acesso do teste. Onde o assistente mostra o favicon do domínio, e não o ícone do servidor, o favicon também é o da marca.
- **Teste e real com cara diferente:** o título e o nome levam o ambiente, para ninguém confundir as duas conexões na lista do assistente.
- **Cada ferramenta tem título curto em português** e as dicas de comportamento certas:
  - só leitura em toda leitura;
  - destrutiva em apagar, arquivar, remover e revogar;
  - idempotente onde repetir com o mesmo id é seguro;
  - mundo aberto desligado quando a ferramenta só age dentro do app.

  O assistente usa essas dicas para decidir quando pedir confirmação à pessoa.
- **Tudo nasce na mesma declaração** de onde saem o comando da CLI e a documentação. Um teste falha quando falta título ou dica numa ferramenta.

## A tela de criar chave

O app é usado por gente técnica e não técnica, então a criação da chave pergunta e explica, em vez de supor.

- **Para qual assistente:** a pessoa marca um, dois ou os três, com o logo de cada fornecedor.
- **Para quê:** MCP (conversar com o assistente), CLI (terminal e scripts) ou os dois. Cada opção tem uma linha simples dizendo o que significa, sem jargão.
- **A escolha guia, não tranca:** o servidor não sabe qual programa o chama, então assistente e uso são rótulos que montam as instruções e a lista. A ajuda diz isso com palavras de quem usa.
- **Ao criar, as instruções são as da escolha:** um bloco por assistente marcado, só com o que usa a chave: o terminal e o arquivo de configuração de cada assistente, e o comando de login da CLI quando ela foi escolhida. Plugins e conectores do navegador e do app não aparecem aqui; uma linha aponta para apps conectados. Cada comando sai pronto para copiar, com o endereço, o ambiente e o nome da conexão daquele lugar. O segredo só vai no comando que precisa dele, e esse comando o grava na configuração do assistente, só do usuário, para valer em qualquer terminal e depois de reiniciar. Nunca use variável de ambiente nem `export`: ela vale só para a janela em que foi digitada, e o assistente aberto em outra janela recebe 401. Fornecedor sem opção de cabeçalho no comando de adicionar ganha um bloco que escreve no arquivo de configuração dele e pode ser rodado de novo sem duplicar.
- **A lista mostra** para quais assistentes e para qual uso cada chave foi criada, ao vivo como o resto.

## A CLI se instala do próprio servidor

Quem cria a chave quase nunca tem a CLI, então as instruções da CLI começam pela instalação, antes do login.

- **Um comando copiado da tela:** um para macOS e Linux, outro para Windows (PowerShell). Cada um baixa um script que o servidor entrega já com o próprio endereço público. Cada ambiente instala de si mesmo, e a CLI tem sempre a versão do servidor com que fala.
- **O servidor serve a CLI:** um arquivo único, gerado no build do app, que roda com Node ou Bun. Ele fica em caminhos exatos que passam pelo código de acesso do teste, porque um terminal não tem cookie e ali não há dado do app. Fica fora um prefixo inteiro aberto.
- **O instalador não surpreende:** não usa sudo nem mexe fora da pasta pessoal. Sem Node nem Bun, ele diz o que falta, com o link oficial, e sai sem instalar nada. Ele baixa para um temporário e só troca no fim. Se a pasta não está no PATH, ele mostra a linha a acrescentar. Rodar de novo atualiza.
- **Versão:** `--version` mostra a versão do servidor. A CLI compara a sua com a do servidor no máximo uma vez por dia e avisa numa linha, sem bloquear. Um comando de atualizar troca o arquivo sozinho.
- **Copiar o comando de instalar não vale como copiar a chave.**

## O registro diz de onde veio

Quem olha um registro precisa saber se uma pessoa o fez na tela ou se ele veio de um assistente, da CLI ou de uma rotina, como o CRM mostra a origem de cada mudança.

- **Origem gravada no gesto:** toda criação e toda mudança guardam, ao lado do autor, por onde chegaram e quem agiu.
  - **Canal:** a tela, o MCP ou a CLI.
  - **Credencial:** uma chave ou um app conectado pela conta, com o nome dela ou dele.
  - **Quem agiu:** uma pessoa, o Claude, o Codex, o Grok ou desconhecido.
  - **Autor:** continua sendo a pessoa dona da chave. A origem complementa o autor, nunca o substitui.
- **A CLI exige dizer quem roda:** todo comando que muda dado leva uma flag obrigatória com quem está rodando: pessoa, Claude, Codex ou Grok. A CLI sabe quais comandos mudam dado pelas dicas de efeito das ferramentas. Sem a flag, ela recusa antes de chamar o servidor e mostra o comando corrigido. Não há variável de ambiente que dispense a flag: cada comando declara quem roda. A CLI manda isso no `_meta` da chamada, e a ajuda e a documentação para agentes ensinam a flag.
- **No MCP, quem agiu vem da conexão:** quem fala MCP é sempre um assistente, e o programa se identifica no `initialize` (`clientInfo`). Esse nome é traduzido para a família do assistente, e o que não se reconhece fica desconhecido, mostrado como veio. As ferramentas não ganham argumento extra. O que vem no `_meta` só vale quando quem conecta é a própria CLI.
- **Na tela, junto do autor:** o detalhe e o histórico do registro mostram o canal e quem agiu, em linguagem de quem usa e com o logo do assistente quando ele é conhecido. O que foi feito pela tela, o caminho comum, não leva marca nenhuma, para não poluir.
- **O que o programa diz de si é rótulo, não prova:** o nome que o cliente manda na conexão pode ser qualquer um. A tela não trata esse nome como verificado. O que é certo (a chave ou o app conectado, e a pessoa) vem do servidor.
- **Filtrável e ao vivo:** a origem entra no evento ao vivo, como o resto do registro, e pode filtrar listas e relatórios. Assim se acha o que um assistente fez num dia, para revisar ou desfazer.
- **Sem dado de quem usa:** a origem guarda nomes de canal e de programa, nunca texto digitado nem a chave.

## Teste e real nunca se confundem

- **Cada ambiente tem a sua chave,** criada nele: a chave do teste não abre o real. O assistente tem uma conexão MCP para cada um, com nomes diferentes.
- **O servidor diz onde está,** sem variável nova quando der para derivar (o teste fica atrás de código de acesso, o real não): no nome do servidor MCP, na primeira linha das instruções (no teste, que os dados não são os reais e o que se faz ali não chega ao real) e na resposta que a CLI lê.
- **A CLI tem um perfil por ambiente** (`--env`), e o real nunca é o padrão: cada comando no real pede a escolha explícita, na flag ou na variável. O cabeçalho da ajuda diz para onde o comando vai, e a CLI recusa quando o perfil diz um ambiente e o servidor responde outro.

## Uma declaração, três saídas

- **Cada operação é declarada uma vez,** com nome, descrição, entrada e saída pelo contrato do app (`th-bun-monorepo`) e a permissão que pede. Dessa declaração saem a ferramenta MCP, o comando da CLI (com flags, `--help` e saída em JSON) e a documentação para agentes. Ferramenta e comando escritos à mão, um ao lado do outro, ficam diferentes com o tempo.
- **Exceções declaradas:** o que só faz sentido em um dos dois (arquivo local e lote na CLI; resposta formatada para conversa no MCP) é marcado assim na declaração, com o motivo em uma linha.
- **Saída para máquina:** a CLI responde JSON quando pedido, com código de saída diferente de zero e o código de erro do contrato quando falha. O MCP devolve o erro com o campo e o código, nunca texto genérico.

## Onde o agente aprende a usar

- **Um lugar fixo:** a documentação gerada da declaração fica no repositório (por exemplo `docs/agents.md` ou `llms.txt`) e também é servida pelo próprio app, para um agente sem o repositório. O `--help` de cada comando e a descrição de cada ferramenta dizem o mesmo.
- **Os artigos de ajuda do app** (quando existirem) também ficam disponíveis pelo MCP, para o agente explicar à pessoa com os nomes da tela.
- **O `AGENTS.md` do projeto** diz como instalar a CLI, como criar a chave e onde está essa documentação.

## Toda funcionalidade nova entra no mesmo trabalho

- **A regra vai no `AGENTS.md` do projeto:** funcionalidade nova, ou mudança no que uma existente faz, atualiza a declaração no mesmo commit. Quem implementa decide se vai para o MCP, para a CLI ou para os dois, e quando fica fora de um deles diz por quê na declaração.
- **Um teste de paridade** percorre as declarações e falha quando uma operação que muda dado não tem ferramenta nem comando, ou quando a documentação gerada está desatualizada. Assim o app não cresce deixando os agentes para trás.
- Na revisão, funcionalidade nova sem entrada no MCP ou na CLI é **must-fix**.

## Pronto quando

- Um agente de qualquer dos assistentes, só com o acesso de uma pessoa e a documentação, faz pelo MCP e pela CLI as tarefas do dia a dia que a tela faz, e o resultado aparece ao vivo na tela de outra pessoa.
- Sem a permissão, o agente recebe a mesma recusa que a tela receberia.
- Apagar a entrada de uma operação da declaração faz o teste de paridade falhar.
