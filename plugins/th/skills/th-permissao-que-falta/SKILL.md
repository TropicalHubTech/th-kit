---
name: th-permissao-que-falta
description: Regra da Tropical Hub para quando uma integração (Slack, GitHub, Google, HubSpot, Microsoft, AWS, ERP ou qualquer outra) recusa algo por falta de permissão, escopo ou acesso. A resposta e o aviso do app dizem o nome técnico exato do que falta, copiado do erro ou confirmado na documentação oficial, de que tipo é (de usuário, de bot, do app, do administrador), onde se libera e o que fazer depois. Use ao conectar ou reconectar um serviço, ao receber 401, 403, missing_scope, insufficient permissions ou AccessDenied, ao pedir a alguém que libere um acesso, e ao criar ou revisar tela de conexão, aviso de permissão, manifesto ou lista de escopos.
---

# Permissão que falta: sempre pelo nome exato

Quem vai liberar um acesso procura uma palavra numa lista longa de permissões. Aviso que só descreve o que falta obriga a pessoa a adivinhar qual é, e ela volta a perguntar. Vale para o que o agente responde e para o que o app mostra.

## O que todo aviso e todo pedido trazem

1. **O nome técnico, copiável e idêntico ao do serviço** (`im:history`, `Contents: Read and write`), com tudo o que falta de uma vez. O nome vem junto da explicação em palavras simples, nunca no lugar dela.
2. **O que ele libera,** em poucas palavras, para a pessoa saber o que está autorizando.
3. **De que tipo é e de quem depende:** do usuário ou do bot, delegada ou do aplicativo, leitura ou escrita; e se é a própria pessoa, o dono do app ou o administrador que libera.
4. **Onde se libera:** o nome da página e da seção como aparecem no serviço, com link direto quando houver.
5. **O passo seguinte:** reconectar, reinstalar, aprovar, trocar a chave. Na maioria dos serviços, o acesso já dado não ganha a permissão nova sozinho.

## Como descobrir o nome, nesta ordem

1. **Leia o erro inteiro,** corpo e cabeçalhos. Muitos serviços já dizem o que falta.
2. **Compare o que a conexão tem com o que o código precisa.** O que ela tem vem do próprio serviço, nunca do que se pediu: a pessoa pode ter desmarcado um item na tela de autorização.
3. **Confirme na documentação oficial, pesquisando na internet, mesmo quando achar que sabe.** Nomes mudam, se dividem e saem de uso. Procure a página do método ou da ação que falhou; ela lista a permissão exigida. Fórum serve de pista, não de prova.
4. **Não achou ou não conseguiu abrir a página?** Diga o que foi tentado e o erro recebido. Nunca invente um nome nem apresente palpite como certo.

Nunca imprima o token para descobrir isso.

## Onde cada serviço diz

| Serviço | Onde ler o que falta | O que confundir custa caro |
|---|---|---|
| Slack | Erro `missing_scope`; o cabeçalho `x-oauth-scopes` traz o que o token tem; a página de cada método lista o exigido | Escopo de usuário (User Token Scopes) e de bot (Bot Token Scopes) são listas separadas. Receber mensagem pede também o evento inscrito, como `message.im`. Escopo novo só vale depois de cada pessoa autorizar de novo |
| GitHub | Cabeçalho `X-Accepted-GitHub-Permissions` na resposta recusada | GitHub App e token refinado usam permissão com nível (Contents: write); token clássico usa escopo (`repo`). Permissão nova em GitHub App precisa ser aceita em cada instalação |
| Google | Motivo `ACCESS_TOKEN_SCOPE_INSUFFICIENT` ou `insufficientPermissions`; o escopo é um endereço inteiro, como `https://www.googleapis.com/auth/drive.readonly` | `accessNotConfigured` e `SERVICE_DISABLED` não são escopo: a API está desativada no projeto, e o que se diz é o nome da API. Papel do IAM não resolve escopo que falta |
| HubSpot | Categoria `MISSING_SCOPES`, com o nome em `requiredGranularScopes`; no `@tropicalhub/kit-hubspot`, `error.missingScopes` | O mesmo erro pode sair quando o plano da conta não inclui o recurso: confira o plano antes de mandar marcar o escopo |
| Microsoft | Página do método no Microsoft Graph, em permissões | A mesma permissão (`Mail.Read`) existe como delegada e como de aplicativo, com alcance diferente; a de aplicativo pede consentimento do administrador |
| AWS | A mensagem de `AccessDenied` traz a ação (`ec2:DescribeInstances`) | Diga também o recurso e a identidade que foi recusada |
| Outros | Página de autenticação ou do método na documentação oficial | Se o serviço não dá nome técnico, use o nome da opção como aparece na tela dele |

## No app

- **O servidor diz o que falta, a tela mostra.** A resposta leva a lista de nomes, calculada da mesma lista que o código usa para pedir o acesso. Um aviso com o nome escrito à mão envelhece na primeira permissão nova.
- **Um só lugar define o que o app precisa.** O pedido de autorização, o manifesto do app e a conferência saem dele; se um deles esquece um item, a pessoa reconecta e o aviso continua.
- **Tudo num pedido só.** Junte o que falta agora e o que a próxima funcionalidade já pronta vai precisar, para a pessoa autorizar uma vez.
- **Só o necessário.** Entre duas permissões que servem, a menor.
- **O nome é selecionável ou tem botão de copiar,** em fonte de código, sem quebrar no meio nem estourar a largura no celular.
- **O resto continua funcionando.** Falta de uma permissão desliga só o que depende dela, e o aviso diz o quê.
- **Quem lê não pode liberar?** O aviso segue a skill `th-pedido-de-desbloqueio`: diz quem libera e leva o nome exato até essa pessoa.
- **Página de cliente é exceção:** ele lê o que deixou de funcionar e que a equipe já foi avisada, sem nome técnico, salvo se for ele quem libera.

## Prova

Teste de regra: tire um escopo da conexão simulada e confira que a resposta traz aquele nome, e só ele; confira que o manifesto e o pedido de autorização têm os mesmos escopos da conferência.

## Revisão

- Aviso ou resposta que diz que falta permissão sem o nome exato: **must-fix**.
- Nome não confirmado no erro nem na documentação oficial: **must-fix**.
- Erro do serviço que traz o nome e o app descarta: **should-fix**.
- Manifesto, pedido e conferência com listas diferentes: **should-fix**.
