---
name: th-api-and-config
description: Regras da Tropical Hub para contrato entre API e front (uma regra, erro com campo, tipos iguais, teste de contrato), para proteção contra requisição forjada por outro site (CSRF), para o .env enxuto (só segredo e o que muda por ambiente), para o acesso rápido em localhost e homologação (entrar como qualquer pessoa sem código) e para projeto novo (ROADMAP.md; a stack e o monorepo estão em th-bun-monorepo). Use ao criar ou mudar rota, formulário que chama API, validação, variável de ambiente, login de teste ou projeto novo.
---

## API e front falam a mesma língua: um contrato, uma regra, nenhum erro mudo

Dois defeitos de contrato recorrentes: a regra do front mais frouxa que a da API (ex.: e-mail com vírgula no fim aceito pelo navegador e recusado com 422) e o erro da API sem dizer o campo (a tela mostra só "Confira os dados informados"). Em todo projeto com API e tela (nossa API e nosso front), os dois lados têm de conversar sem ruído:

- **Uma regra, uma fonte.** Regra de validação (e-mail, CPF, tamanho, formato, intervalo, obrigatório) existe uma vez só e os dois lados a usam. Em projeto novo (monorepo Bun, ver `th-bun-monorepo`), o front e a API importam o schema (`zod`) do mesmo pacote de contrato, sem cópia, e o conversor do contrato transforma o erro do schema no formato de erro da API. Só em projeto legado com repositórios separados o front copia **exatamente** a regra do schema da API (mesmo regex, mesmos limites, mesmo critério de "vazio") com um comentário apontando o arquivo de origem, e um teste de contrato (abaixo) trava a divergência. Front mais frouxo que a API é **should-fix**; front mais rígido que a API (recusa o que o servidor aceitaria) também.
- **O servidor é a autoridade e sempre diz o campo.** Todo erro de validação (422) devolve **quais campos** falharam e **um código estável do motivo** (`invalid_email`, `too_short`, `already_exists`), sem repetir o valor digitado (LGPD: nunca ecoar CPF, e-mail, senha). Formato único de erro em toda a API (ex.: `{ error: { code, message, fields: { email: "invalid_email" } } }`); o front traduz o **código** para a mensagem pt-BR da tela (a API não é dona do texto de tela, e o texto vive num lugar só). Erro sem campo identificado numa rota de formulário é defeito da API (must-fix).
- **O front mapeia sempre.** Todo erro com campo vai para o campo certo (e para o passo certo, em formulário em etapas), com mensagem específica e a saída. O alerta genérico só existe para o que não é de campo (rede, sessão, serviço fora) e diz o que fazer. Um código de erro que o front não conhece cai numa mensagem de campo segura ("Confira este campo"), nunca no alerta do formulário todo, e vira aviso no console de desenvolvimento para alguém completar o mapa.
- **Tipos e formas iguais nos dois lados.** O formato de cada resposta e de cada requisição (nomes, nulos, listas vazias, datas em ISO UTC, números e dinheiro) é um tipo declarado e exportado pelo pacote de contrato compartilhado (em projeto legado, gerado a partir do schema da API), nunca reescrito à mão com "mais ou menos igual". Lista vazia é `[]`, não `null`; campo opcional ausente é omitido, não string vazia; se a API muda, o tipo muda e o compilador do front acusa. Exemplo: front que manda `null` para lista vazia e API que responde 422 "Envie uma lista".
- **Mudança de contrato é mudança nos dois lados, no mesmo trabalho.** Quem altera uma rota, um campo, uma regra ou um código de erro atualiza o consumidor, o tipo e a doc no mesmo PR (ou em PRs ligados e entregues juntos), e confere a outra ponta de verdade antes de dizer "pronto": roda o fluxo no navegador contra a API real, não só os testes de cada lado. Mudança que quebraria o front em produção em deploy separado é compatível para trás (aceita o antigo e o novo) até os dois estarem no ar.
- **Teste de contrato curto e de regra:** um teste que alimenta a regra de validação do front com um conjunto de casos (válidos e inválidos, os que já deram problema, como e-mail com vírgula no fim) e confere o veredito contra o schema/regra da API, para uma divergência falhar na hora. Vale só para regras em que o usuário confia (CPF, e-mail, telefone, data, senha, o que o servidor recusa); sem teste de texto.
- **Resiliência combinada:** erro que o servidor pode dar por corrida (CPF que ficou indisponível entre o "Continuar" e o envio final) tem rede de segurança no passo final, com mensagem tão específica quanto a segurança permite (ver anti-enumeração: dado pessoal existente se diz de forma neutra). Limites de taxa e estados de espera (429, "aguarde 30 s") chegam ao front com o tempo de espera e viram mensagem e contagem na tela, nunca um erro mudo.
- **Revisão (PR, refutação):** rota de formulário que devolve erro sem campo é **must-fix**; regra duplicada à mão no front sem referência à origem nem teste de contrato é **should-fix**; tipo escrito à mão que difere da resposta real é **should-fix**; alerta genérico onde o campo é conhecido é **should-fix**. O briefing de todo subagente que mexe em API ou em formulário repete esta seção.

## `.env` enxuto: só segredo e o que muda por ambiente

Variável demais no `.env` vira uma lista que ninguém mantém. Em qualquer projeto, o `.env` leva **somente**:

1. **Segredos** (tokens, senhas, chaves, pepper, URL de banco de produção com senha).
2. **O mínimo que muda de verdade entre ambientes** e não tem valor padrão seguro (ex.: URL pública do front em produção).

Fica **fora do `.env`**, sempre:
- **Regra de negócio e parâmetro editável** (prazos, validades, limites, tentativas, textos, listas): vai em constante nomeada no código (um arquivo de configuração só) e, quando o cliente precisar mudar, vira configuração na interface administrativa guardada no banco. Nunca uma variável por parâmetro, nem "override por env" de cada número.
- **Identificadores que não são segredo** (ids de template de e-mail, id de portal, nomes de fila, URLs públicas fixas): constante no código ou configuração na UI.
- **O que dá para derivar** de outra variável ou do ambiente (origens permitidas a partir da URL do front, modo do notificador a partir de `NODE_ENV` e da presença do token, porta, nome do cookie).
- **Chaves de comportamento de desenvolvimento** (modo de senha simples, e-mail real em vez de console): script do `package.json` (`dev:easy`, `dev:mail`), nunca linha permanente no `.env`.
- **O que dá para configurar na UI** do serviço (HubSpot, Vercel, painel do provedor) em vez de no código.

Regras de bolso:
- Valor padrão seguro para desenvolvimento vai no código; só a produção exige a variável, e o programa recusa subir sem ela com mensagem clara.
- Antes de criar uma variável nova, pergunte-se: é segredo? muda por ambiente sem padrão seguro? Se as duas respostas forem não, é constante ou configuração.
- `.env.example` lista só o que o `.env` realmente precisa, com uma linha de comentário curta cada; nunca uma lista de "opções disponíveis".
- Ao mexer em um projeto cujo `.env` já cresceu, enxugue no mesmo trabalho (mova para código/UI, apague o que ficou sem uso) e diga o que mudou. Revisão (PR, refutação): variável nova que não é segredo nem muda por ambiente é **should-fix**.

## Requisição forjada por outro site (CSRF)

- **A defesa vem do login da kit, sem token de formulário:** cookie de sessão `__Host-`, `HttpOnly` e `SameSite=Lax`, e toda rota que muda dado confere a origem antes de ler qualquer coisa: com `Sec-Fetch-Site`, `cross-site` e `none` são recusados, e `same-site` só passa com o `Origin` na lista exata do app; sem o cabeçalho, vale o `Origin` na mesma lista. Teste e real são domínios irmãos, e é a lista exata que os separa.
- **GET nunca muda dado.**
- **Fica fora da conferência só o que não usa cookie** (MCP com chave, troca de token do OAuth), e o motivo fica escrito ao lado.
- **O teste percorre a tabela de rotas do próprio servidor,** nunca uma lista escrita à mão: rota nova sem a conferência falha sozinha. Rota que recusa de outro jeito entra numa lista curta, com o porquê.

## Acesso rápido fora da produção

Projeto com login tem, em localhost e homologação, uma entrada rápida: a tela de login lista as pessoas ativas e um clique entra como a escolhida, para testar papéis e tempo real com duas contas. O login normal continua disponível ao lado.

- **Em localhost, ligado sozinho. Em homologação, só com uma variável explícita,** e com dado inventado: quem tem o link entra como qualquer pessoa. **Em produção, nunca** ligue a variável; com ela ligada fora do localhost, o programa avisa no log a cada subida.
- **Quem decide é o servidor.** Desligado, a rota responde como inexistente e a tela não traz a lista nem rastro dela. Em localhost, o pedido também precisa ter vindo pelo próprio localhost, sem proxy ou túnel no caminho.
- A sessão criada é a mesma do login normal, com as mesmas permissões e a mesma conta ativa; nada de atalho que pule a conferência de acesso.
- Teste de regra: desligado responde 404, pessoa inativa não entra, origem de fora é recusada.

## Projeto novo: monorepo Bun e ROADMAP.md

- **Stack e estrutura:** todo projeto novo (API, front, worker, biblioteca) nasce como monorepo Bun, seguindo a skill `th-bun-monorepo` (invoque-a antes de criar qualquer pasta). Não há framework de API fora do Bun, nem gerenciador de pacotes diferente do Bun.
- **Roadmap:** todo projeto novo tem um `ROADMAP.md` na raiz (feito, em andamento, pendente, com a origem de cada item) e o `AGENTS.md` aponta para ele; marque o item no mesmo PR que o entrega.
