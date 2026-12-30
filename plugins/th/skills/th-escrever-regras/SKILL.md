---
name: th-escrever-regras
description: >-
  Como escrever ou editar uma regra, skill, agente ou as instruções globais (`CLAUDE.md`/`AGENTS.md`) da Tropical Hub: só a instrução, sem jargão de origem ("regra do usuário", "regra da casa"), sem datas no texto (só a da última alteração, que é registrada fora do texto), sem dado de cliente (LGPD), sem frase pronta como exemplo de texto que a IA vai escrever (descreve-se o que o texto contém, nunca a redação), e onde cada coisa mora (skill, regra compartilhada, anexo, agente, arquivo montado). Use SEMPRE ao criar, editar, atualizar, melhorar, podar ou revisar qualquer regra, skill, agente, instruções globais (`CLAUDE.md`/`AGENTS.md`) ou entrada de memória, inclusive quando o usuário só pedir "lembre disso".
---

# Escrever regra e skill: só a instrução

Quando o usuário pedir "crie uma regra", "salve essa skill", "lembre disso daqui para frente" ou mandar corrigir uma regra existente, o texto que fica no arquivo é **a instrução**, não a história de quem pediu nem de quando.

## 1. Sem jargão de origem

Não escreva "regra do usuário", "regra da casa", "decisão do dono", "pedido do usuário", "reforçada em", "caso que originou" seguido de data, ticket ou cliente. A regra vale por si. Se o porquê ajuda a aplicar bem, escreva-o em uma frase neutra, sem nome nem data ("evita que o cliente aprenda que tudo é instantâneo").

Errado: um título de regra seguido de "regra do usuário" e uma data entre parênteses.
Certo: o título sozinho, que diz o que fazer ("Imperfeição achada: corrigir, não listar").

## 2. Sem datas no texto

Nenhuma data no título, em parênteses, em "testado em", "aprendido em", "pesquisa de" ou "atualizado em". A única data que existe é a da **última alteração** de cada regra, skill ou agente, e ela fica fora do texto: o histórico do git a registra sozinho. Não escreva essa data à mão.

Exceção: data que faz parte da instrução (versão de ferramenta, prazo de uma regra de negócio, formato de exemplo como `DD/MM/AAAA`).

## 3. Sem dado de cliente (LGPD)

Regra, skill e agente podem ser copiados para o time e publicados. Nunca cite neles:
- nome de cliente, empresa, pessoa, apelido ou cargo que identifique alguém;
- endereço, e-mail, telefone, domínio, CNPJ, CPF;
- número de ticket, ID de portal, de conta, de instância, de negócio, de projeto;
- valor, contrato, nome de repositório ou de servidor que identifique um cliente.

Use "o cliente", `<id do portal>`, `<ticket>` ou um número de exemplo (`12345678`). O caso que motivou a regra entra como cenário genérico ("um cliente que mudou a configuração sozinho"), nunca com os nomes reais. Exemplo de mensagem ou de comando usa dados inventados.

## 4. Antes de salvar

1. Releia o texto novo procurando: nome de cliente ou de pessoa, número com 7 ou mais dígitos, domínio, `regra do usuário`, `regra da casa`, qualquer `dd/mm`.
2. Uma regra por assunto; se já existe regra parecida, edite-a em vez de criar outra.
3. Skill nova: nome com prefixo `th-`, guardada na pasta de skills do projeto/equipe e versionada.

## 5. Nunca frase pronta como exemplo de texto que a IA vai escrever

Skill, regra ou agente que ensina a escrever mensagem, comentário, e-mail, laudo, resposta ou qualquer texto para pessoas não traz frase pronta como modelo, nem "padrão de abertura", nem "exemplo de fecho", nem lista de saudações permitidas. Toda IA que ler a skill copia a frase ao pé da letra, e todas as mensagens passam a sair com a mesma sequência de palavras, o que o leitor percebe e rejeita.

- **Descreva o que o texto precisa conter e em que ordem** (elementos, intenção, tom, tamanho), em termos abstratos, nunca a redação. Ex.: "diga que o motivo foi encontrado, nomeie os dois recursos pelo que fazem, diga que cada um funcionava bem" em vez de uma frase completa com lacunas.
- **Proibição pode ter texto:** lista do que NÃO escrever (fórmulas gastas, frases que soam a desculpa ou a culpa) é permitida, porque ensina a evitar. Frase positiva a imitar, não.
- **Se o exemplo for indispensável**, use contraste: dois ou mais exemplos bem diferentes entre si, marcados como ilustração do tipo de variação, nunca um só. Prefira descrever a variação ("troque a ordem, o vocabulário e o tamanho") a exemplificá-la.
- **Código, comando e sintaxe são exceção:** comandos, flags e formatos fixos (`--nome`, sintaxe de Slack, URLs com `<id>`) podem ter exemplo literal, porque devem sair exatamente iguais.
- Antes de salvar, releia a skill procurando aspas com frase completa em contexto positivo ("escreva", "use", "abra com", "por exemplo"). Troque cada uma por descrição.

## 6. Onde cada coisa mora e como a mudança chega a todos

Tudo mora no repositório público `TropicalHubTech/th-kit`, em `plugins/`. Cada projeto carrega uma cópia, gravada por `plugins/enable.sh` e comitada com ele. A cópia (`.agents/skills`, `.claude/skills`, `~/.claude/plugins/...`, `~/.codex/skills`, `~/.grok/skills`) é descartável: nunca a edite.

- **Skill de trabalho** (vale em qualquer projeto): `plugins/th/skills/<nome>/SKILL.md`.
- **Skill de rotina** (Productive, prazos, ata, agenda): `plugins/th-rotina/skills/<nome>/SKILL.md`.
- **Regra que vale sempre:** `plugins/th/instructions/core.md`. Detalhe de um ambiente só: `claude.md`, `codex.md` ou `grok.md` na mesma pasta. Depois de editar, rode `bun run plugins:build`; nunca edite `instructions/built/`.
- **Resumo das regras de interface:** `plugins/th/rules/interface.md`. **Agente:** `plugins/th/agents/<nome>.md`. **Hook:** `plugins/th/hooks/`, registrado em `hooks.json`.
- **Regra que só vale num projeto:** no `AGENTS.md` ou em `.claude/skills/` daquele projeto, não aqui.
- **Procedimento longo vira skill;** o núcleo guarda a regra, o porquê e a indicação da skill. O que um hook já recusa fica em uma linha que diz isso.
- **Dado de cliente ou de pessoa** que uma skill precisa (ids, domínios, nomes) fica em arquivo local em `~/.config/tropical-hub/`, que a skill manda ler. O repositório é público e o histórico do git não esquece.

**Aprendeu algo no meio de um projeto e a skill precisa mudar:**

1. Clone o `th-kit` ou use o clone que já existe na máquina, atualize a `main` e abra uma branch. Não misture com o repositório do projeto.
2. Edite a skill e rode `bun run plugins:check`.
3. Abra o pull request no `th-kit`, em inglês no título e na descrição, dizendo o que a skill passa a ensinar.
4. Depois do merge, os projetos se atualizam sozinhos: a próxima entrega em cada um começa por `bash .agents/th/update.sh`, em um commit só disso, e os demais devs recebem no `git pull`. No projeto em que você está, rode agora. Não existe número de versão para subir: cada commit é uma versão, e o que entra na `main` chega a todos sem outra conferência.
