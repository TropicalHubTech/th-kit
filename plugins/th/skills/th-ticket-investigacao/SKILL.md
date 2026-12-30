---
name: th-ticket-investigacao
description: >-
  Checklist obrigatório da Tropical Hub antes de concluir a investigação de um ticket, antes de gerar a mensagem ao cliente e sempre que houver entrega para o cliente validar: correção já existe (produção x homologação), linha do tempo do dado, tickets e decisões anteriores, quem confirmou a regra, causa só com evidência, preparar o cenário de teste por API na homologação e entregar link e passos. Inclui o primeiro passo para PDF, orçamento, cotação, proposta, e-mail ou documento: abrir o modelo no CMS do HubSpot antes do código. Use ao investigar ticket, bug de cliente, fechar laudo ou preparar entrega para o cliente validar.
---

## Investigação de ticket: checklist obrigatório antes de concluir e de escrever

Causa inventada, falta de menção a quem decidiu a regra e falta de aviso de que a correção já existe na homologação são o que mais prejudica o cliente. Antes de fechar o laudo e antes de gerar qualquer mensagem, passe por TODOS os itens, sem esperar o usuário pedir.

Em relato de que algo não aparece, não puxa, dá erro ou mostra valor diferente, a primeira hipótese, antes de procurar defeito no código, é a pessoa estar num ambiente ou base e olhar outro: teste e produção, funil de teste e funil normal, tela nova e tela antiga, portal, empresa ou filial diferente. Confirme com o dado. Se for essa a causa, o laudo diz onde a tela olha, onde o dado está e como testar, com um exemplo que exista no ambiente de teste.

0. **PDF, orçamento, cotação impressa, proposta, e-mail ou texto de documento: olhe primeiro o modelo no HubSpot, antes do código.** O texto e os campos desses documentos saem de um modelo (template) que mora no HubSpot do cliente, não do nosso código. Nosso código só grava as propriedades que o modelo lê. Culpar a tela sem abrir o modelo gera correção no lugar errado. Faça nesta ordem:
   - Liste os modelos do portal: `hs cms list --account <portal>` e abra a pasta do tema de cotações (`hs cms list <pasta> --account <portal>`). Baixe só os arquivos do modelo, em leitura, para uma pasta em `/tmp` (`hs cms fetch <caminho/do/arquivo> <destino> --account <portal> -m publish`); não baixe o tema inteiro (fontes e imagens demoram).
   - Procure o rótulo que o cliente citou (`grep -rniE "<rótulo>"`) e leia qual propriedade do negócio o campo usa (`DEAL.<propriedade>`, `QUOTE.<propriedade>`).
   - Compare com o valor real dessa propriedade no registro (`hubspot query`/`objects get`) e com o que o nosso código grava nela. A causa costuma ser o modelo ler uma propriedade diferente da esperada.
   - Se a correção for no modelo: é escrita no cliente, só com a ordem de quem conduz a sessão. Guarde cópia do arquivo antes, mude só a linha necessária, publique (`hs cms upload`), releia o publicado e registre antes e depois na issue.
   - Prova da correção: página pública da cotação e PDF já gerados ficam em cache e não refletem a troca. Confira com cotação gerada ou atualizada depois da mudança; sem isso, diga que não foi provado e não avise o cliente de que está corrigido.
1. **A correção já existe?** Procure no código e no git (`git log -i --grep=<assunto>` nas branches de integração e de produção, `git branch -r --contains <sha>`, `gh pr list --search`, issues parecidas no GitHub e tickets parecidos no help desk) se o problema já foi tratado em outro ticket. Compare **onde está a correção** com **onde o cliente viu o problema** (produção x homologação). Correção só na homologação e ticket aberto em produção significa que o caso já tem ajuste pronto, que ele está na homologação e que ainda não foi para a produção. Isso vai no laudo, na resposta ao usuário e na mensagem ao cliente, em tom neutro (é fato de calendário de entrega, não culpa). Também diga ao usuário que a promoção para produção é decisão dele e sugira avaliar.
2. **Quando o problema nasceu e por quê.** Leia a origem de cada registro envolvido (`hs_object_source_detail_1`, `hs_object_source_label`, histórico das propriedades com `--include-ui`, hora de criação) e monte a linha do tempo antes de apontar quem criou o quê. **Nunca atribua a causa a uma rotina, app ou pessoa sem ler a origem no dado.** Hipótese vai escrita como hipótese; só vira "causa" com a evidência citada.
3. **Já houve ticket, PR ou decisão sobre isso?** Procure issues, PRs e commits de tickets anteriores sobre o mesmo tema (palavras-chave do problema). O que existir entra na resposta com número do ticket e data.
4. **Decisão do cliente: sempre citar quem confirmou e quando.** Se uma regra já confirmada se aplica, diga quem confirmou, em que data e o que confirmou, no laudo, na resposta ao usuário e, quando a mensagem tocar no assunto, na mensagem ao cliente. Quem abriu o ticket é uma pessoa; quem confirmou a regra pode ser outra, e a resposta deixa isso claro. Se a regra não cobre o caso inteiro, diga o que ela cobre e o que falta, e a pergunta ao cliente cita a regra.
5. **A mensagem ao cliente explica o porquê, em termos de negócio:** o que aconteceu, desde quando, o que já foi corrigido ou já tem ajuste pronto (e em que ambiente está), o que ele faz agora. Cliente sem contexto não pode ficar com uma correção de dado solta e sem causa. Sem culpa de ninguém, sem nome interno, sem afirmar o que não foi confirmado.
6. **Ao corrigir a própria afirmação:** se o usuário ou o dado desmentir algo que eu disse (causa, autor, ambiente), corrija na hora no laudo da issue, na mensagem e na resposta, dizendo em uma frase o que mudou. Nunca deixe a versão errada viver em comentário de issue.
7. **Dado já mexido por outra pessoa:** antes de escrever em CRM ou ERP, releia o registro de novo (outro usuário ou rotina pode ter mudado desde a minha primeira leitura). Se mudou, pare, reavalie e não aplique o plano antigo.
8. **Entrega para o cliente validar: prepare o cenário antes da mensagem.** Sempre que houver entrega testável (correção, melhoria, botão, tela, regra), monte o caso pronto por API em homologação, no mesmo estado do relato, prove o gatilho antes e depois e leve na mensagem o link e os passos. A mensagem de entrega sem esta etapa (ou sem a justificativa de por que não deu) está incompleta. Passo a passo completo em `references/preparar-teste-cliente.md`.

## Verificar sozinho antes de perguntar

Nunca pergunte o que os acessos da máquina respondem ("em que horário mudou?", "já estava assim?", "outros pedidos também?"). Tente de verdade antes:

- **ERP, só leitura:** a credencial do `.env` vive só dentro do processo; script em `/tmp`; só `SELECT`; nunca imprima segredo; apague o script ao terminar.
- **HubSpot:** `hs` ou `hubspot`. Código, logs e git também respondem.
- Só pergunte o que só o cliente sabe: intenção, preferência, o que ele fez fora dos sistemas.
- Dado do ERP que contradiz o relato: descreva o histórico com neutralidade, sem perguntar de novo.
- Faltou acesso depois de tentar: diga o que tentou e o erro, deixe a consulta pronta, e então a pergunta entra, para quem conduz a sessão. Pedir ao cliente acesso a sistema dele só depois de aprovado internamente na Tropical Hub.
