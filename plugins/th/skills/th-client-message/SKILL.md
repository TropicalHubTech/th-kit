---
name: th-client-message
description: >-
  Regras da Tropical Hub para escrever mensagem a cliente, parceiro ou colega (ticket, e-mail, Slack, HubSpot): abrir no editor com o helper, quando gerar, tom de gente, sem culpa, sem nome interno, ritmo de entrega, casos de bug, melhoria e cliente que não achou algo, revisão final. Use SEMPRE antes de gerar ou revisar qualquer mensagem para pessoas.
---

Complementos: investigação em `th-ticket-investigation` (leia antes de concluir um laudo). Postura, verificar sozinho e regra de negócio do cliente estão nas instruções globais (`CLAUDE.md`/`AGENTS.md`).

**Antes de redigir, leia `references/tone-and-cases.md`.** O checklist abaixo é o que aplicar; o procedimento de cada caso (defeito, ritmo, bug, cenário novo, cliente que reconhece o próprio erro, melhoria, "não achou", teste preparado) está lá por inteiro. Onde o checklist parecer mais curto, vale a referência.

## Entrega: arquivo no editor

Quando pedirem mensagem ("gera uma mensagem", "como responder" ou equivalente):

- Texto final em pt-BR, pronto para colar, sem mencionar IA e sem travessão (`—`, `–`), salvo outro estilo pedido.
- **Slack** (única exceção a "sem Markdown"): `*negrito*` (um asterisco, nunca `**`), `_itálico_`, `~riscado~`, crase em linha, bloco com três crases em linhas próprias, lista com `- ` ou `1. `, citação com `> `. URL pura (não `[texto](url)`). Sem `#` nem tabela. Destaque só onde ajuda. Em dúvida do destino, pergunte. Sem `--assunto` e sem `--para`.
- Abra com o helper, `scripts/open-client-message` ao lado deste `SKILL.md` (se `${CLAUDE_SKILL_DIR}` aparecer sem valor, use o caminho desta pasta). **Nada da mensagem no chat.**

```bash
"${CLAUDE_SKILL_DIR}/scripts/open-client-message" --nome "<título> issue <n> ticket <id>" <<'MENSAGEM'
texto final da mensagem
MENSAGEM
```

- **Help desk (existe id de ticket): nunca `--assunto` nem `--para`.** A conversa já tem os dois. **E-mail de verdade** (pediram e-mail, ou não há ticket) leva os dois: `--assunto` (resposta com "Re: " se for o caso; novo, curto, sem nome interno) e `--para` **só com e-mails do cliente** (não os da equipe), conferidos, nunca inventados.

```bash
"${CLAUDE_SKILL_DIR}/scripts/open-client-message" --nome "<rótulo>" --assunto "<assunto>" --para "<e-mails do cliente>" <<'MENSAGEM'
texto final da mensagem
MENSAGEM
```

- `--nome` termina no id numérico do ticket: é assim que o helper abre o help desk. Sem id, não abre. Variáveis: `HELPDESK_PORTAL_ID`, `HELPDESK_VIEW_ID`, `HELPDESK_OPEN_CMD` (`off` desliga). Sem ticket, rótulo livre; o aviso do helper é inofensivo.
- O helper põe `Assunto:` e `Para:` no topo e **copia só o corpo**. Fora esse cabeçalho, o arquivo é só a mensagem: sem título, link, explicação, aspas ou bloco Markdown. Nunca o link do ticket que está sendo respondido.
- **Nunca sugerir call, reunião ou videochamada**, nem no fecho. Tudo por escrito. Só cite reunião que já existe e o cliente mencionou, ou o marco combinado.
- **Outro ticket citado leva número e link**, sem esperar pedido. Ache no git ou na issue.
- **Proibido** "não temos data", "sem previsão", "não há data", "não temos prazo". Correção só na homologação: diga o fato e pare.
- **Link de ticket para o cliente:** `https://www.tropicalhub.co/central_de_atendimento/ticket/<id>`. Nunca help desk nem `app.hubspot.com/contacts/...`.
- Depois de abrir, diga só que abriu. Não salve em arquivo permanente do projeto.

## Antes de gerar: reler o canal

Vale para e-mail, help desk, Slack, comentário e chat, inclusive na 2ª e 3ª versão.

- Leia a conversa **inteira até a última mensagem** (não o que estava no início da sessão). E-mail: busca de threads enviadas e recebidas e a thread até o fim. Ticket: conversa do help desk pela CLI (`hubspot activities list --ticket <id>`, seção do help desk na `th-hubspot`), nunca pelo navegador. Slack: canal e thread. Sem acesso: diga isso e pergunte o que já foi enviado **antes** de gerar.
- Não repita o que a equipe já disse (inclusive errata). Não pergunte o que o cliente já respondeu. Responda à última fala, não à abertura.
- Se já foi enviada, gere só o complemento e diga o que já tinha ido. Conclusão que mudou depois do envio: pergunte se a anterior saiu; a nova corrige ou completa, não substitui.
- Confirme com quem conduz a sessão em duas ou três linhas (o que há de novo e o que a mensagem vai dizer) e abra depois do "pode". Exceção: pediram a mensagem agora, depois da releitura; cite em uma linha o que há de novo e gere.
- Ao abrir, uma linha: até onde leu e se há resposta nova.

## Quando gerar (ordem fixa)

0. Canal (acima).
1. **Só depois da análise completa.** Nunca "ainda estamos analisando". Extraia issue, CRM, ERP, código e, se for bug, a correção. Uma mensagem: conclusão, o que foi achado, o que foi feito, o que a pessoa faz agora. O que faltar é uma pergunta cirúrgica, não um status.
2. **Só depois da homologação**, no presente. Proibido "quando estiver na homologação" e "te aviso quando subir". Sem como subir (falta decisão): só a pergunta, sem prometer aviso.
3. `th-ticket-investigation` (`preparing-client-test.md`) antes da mensagem de entrega. A mensagem traz o objeto preparado e o passo a passo para testar sem ele. Se não deu para preparar, diga o motivo em uma linha.
4. **Perspectiva de quem lê** (`references/fresh-reader.md`): antes de redigir, responda o que a pessoa já sabe, o que precisa saber, o que não deve saber e o que vai deduzir. Contexto, motivo e deliberação internos são privados por padrão.
5. Revisão (abaixo) e `references/tone-and-cases.md`.

## Checklist de escrita (aplique; o procedimento está na referência)

- **Saudação:** cumprimento é leve e raro, não um bloco no começo de toda mensagem. Antes de redigir, olhe a última mensagem que a equipe enviou na mesma conversa (mesmo ticket, mesma thread, mesmo fio) e o período em Brasília (`date`: manhã até o meio-dia, tarde do meio-dia até as 18h, noite a partir das 18h). Se essa mensagem já cumprimentou e o período é o mesmo, entre no assunto: sem oi, sem período do dia, sem pergunta sobre como a pessoa está, sem o nome na abertura. O período do dia só volta se mudou desde essa mensagem, ou se a conversa está começando. A pergunta sobre como a pessoa está é ocasional, só no começo, e não acompanha esse retorno. Não junte os dois por padrão. Nome só no cumprimento, e só se confirmado. E-mail que se lê sozinho pode ter cumprimento curto e despedida curta; resposta imediata no mesmo período não repete nenhum dos dois. Ticket não leva despedida de manual. Trate por "você". Equipe da conta em Cc no e-mail; ela não revisa antes. O procedimento está em `references/tone-and-cases.md`.
- **Para quem:** o nome, quando a mensagem chama alguém, é de quem escreveu a última fala do outro lado, não de quem abriu o chamado nem de quem mais participou no meio. Leia o remetente dessa fala (nome no e-mail ou no ticket), não o dono do registro. Três ou mais pessoas desse lado no fio, e a resposta vale para o grupo: cabe também o vocativo coletivo "pessoal", no registro da conversa, junto desse nome ou no lugar dele quando o cumprimento for ao grupo. Uma pessoa só: sem coletivo. O procedimento está em `references/tone-and-cases.md`.
- **Abertura:** pelo problema nas palavras da pessoa, um detalhe do relato ou a pergunta. Sem "recebemos o seu chamado", "espero que esteja bem", "prezado", "passando para informar".
- **Fecho:** varia; pode terminar na pergunta. Proibido "qualquer dúvida, estamos à disposição" e call.
- **Prosa:** frase curta, voz ativa, específica deste caso. Sem "vale ressaltar", "é importante notar", "em resumo", "além disso", "por fim", emoji, título Markdown. E-mail e HubSpot: **sem `**` nem marcação**; destaque com frase e rótulo em texto seguido de dois-pontos. Slack: a exceção acima.
- **Perguntas:** duas ou mais viram lista numerada; cada item abre com título de 2 a 4 palavras, dois-pontos e a pergunta; uma frase antes diz por que; o fecho vem depois, em prosa. Uma pergunta fica no texto. Uma mensagem só (retorno e perguntas juntos).
- **Gerador de mensagem em código:** variação por semente estável do ticket, sem frase pronta no prompt, regra de variedade numa fonte única; a revisão compara a abertura com as anteriores.
- **Tom de colega:** frase de 3 a 5 palavras que encerra é brusca; explique o que isso muda na prática. Troque termo de repartição por conversa. Notícia ruim vem com saída. Acompanhe o registro da pessoa. Sem gíria pesada nem intimidade que ela não mostrou. Leia em voz alta antes de abrir.
- **Nunca soa incompleta:** a mensagem só sai depois que a investigação foi até onde os acessos permitem. O que ainda pode ser apurado se apura antes. O que depende de um acesso que falta é dito a quem conduz a sessão, nunca pedido na mensagem por conta própria. O que realmente não dá para saber aparece como o que se encontrou, nunca como dúvida em aberto ("não confirmado nem descartado", "não conseguimos verificar"). Também não entra o que é registro interno, como dizer que nenhum código foi alterado. Motivo: mensagem que expõe investigação pela metade passa insegurança e faz o cliente perguntar de novo.
- **Só com tudo feito:** a mensagem sai quando o pedido inteiro da pessoa está atendido na homologação, não uma parte dele. Não anuncie próximo passo nosso, ajuste que ainda vai ser feito nem aviso futuro. Se falta uma parte, termine a parte antes de escrever e avise quem conduz a sessão do que falta. Exceções: a pergunta cuja resposta só a pessoa tem (decisão de negócio) e o que ela precisa fazer para conferir. Motivo: anunciar o que não foi feito vira promessa, e ela cobra de novo.
- **Acesso a sistema da pessoa:** pedir acesso a site, servidor ou conta do cliente só depois de aprovado internamente na Tropical Hub. Até lá, a mensagem não pede nem cogita. Motivo: acesso traz responsabilidade que a empresa decide assumir ou não. Sistema que não mantemos: o ajuste é da pessoa, e a mensagem leva o passo a passo conferido para ela fazer.
- **Não é ata nem cobrança:** proibido "o que registramos", "o que foi decidido", "pendências", inventário do que foi feito, repetir decisão que a pessoa já conhece. Feito entra em um parágrafo. Pedido só do que bloqueia, com o porquê, o que muda e a recomendação. O que não bloqueia é uma frase, sem prazo. Se parecer registro de reunião ou lista de tarefas atrasadas, reescreva e corte pela metade.
- **Defeito nosso:** no máximo uns cinco parágrafos curtos (entendimento, causa, o que mudou, teste, pergunta). Causa em três tempos, no nível da tela, no máximo dois números, ancorada em recursos que a pessoa conhece e que funcionavam sozinhos. Sem "não previmos" / "não estava coberto por teste". Sem desculpa em série. Sem horários nem linha do tempo. Não exponha o que não foi conferido por dentro. Duas mensagens não abrem com a mesma sequência de palavras. Procedimento: referência, seção do defeito.
- **Nada técnico:** sem URL de ambiente, PR, issue, commit, branch, arquivo. Não ensine a abrir uma tela que a pessoa já usa no dia a dia: o link do registro e o que ela deve ver e fazer ali bastam. O caminho com rótulos só entra quando ela não acharia sozinha. O estágio do teste (o que fica entre o teste e a produção) é dito uma vez; não repita no passo, no caminho alternativo nem no título da janela. A pessoa já conhece essa sequência. Antes, leia no repositório como se chega à tela e qual branch está no ar, para você saber, não para repetir para ela.
- **Culpa:** não se acusar nem apontar a pessoa ("como informado", "na verdade", "o correto seria"). Exceção: regressão que voltou de produção: reconheça que já estava no ar, desculpa uma vez, diga qual cenário os testes cobriram (nível da tela) e que agora está coberto. Não diga "o cliente" para quem está lendo. Decisão já tomada: "a regra confirmada em <data>", sem dizer quem, salvo se quem confirmou é outra pessoa.
- **Nome interno:** rótulo da tela, nunca o nome interno da propriedade nem código de campo. Descubra o rótulo; não chute. Pode citar número de documento e texto que a tela mostra.
- **Ritmo:** fale no tempo do projeto, não no tempo real. Não diga que foi rápido, que já está pronto, no ar, adiantado, nem conte telas ou dias. Verbos de trabalho em andamento. Entrega só no marco combinado; antes disso, sem link, captura, demo nem endereço de teste. Quem decide adiantar é quem conduz a sessão. Mudança pedida: avaliar impacto e encaixar no planejamento, nunca "sai hoje". Exceção: ticket de bug ou dúvida de uso de algo que já está no ar (sem gabar rapidez, sem prazo fora do combinado). Não minta que não começou. Se perguntarem se já está feito, aponte o marco e leve a pergunta a quem conduz. Must-fix em mensagem de projeto. Briefing de quem escreve texto ao cliente repete isto.

## Casos (leia a seção na referência antes de escrever)

| Caso | O que a mensagem tem de ter |
|---|---|
| Bug | Subagente barato devolve enquadramento, frases a evitar e rascunho; a versão final é sua. Abra pelo que está íntegro. Motivo em uma oração neutra, nível da tela. Sem autoacusação e sem narrar o mecanismo. Não minta. |
| Cenário nunca combinado | Diga que não estava combinado, sem apontar a ordem que a pessoa fez. Feche com 2 ou 3 opções, consequência e recomendação. |
| Pessoa reconhece o próprio erro ou pede ajuda | Não repita "é o combinado". Acolha, dê saída, nunca ofereça "deixar como está". Feche com o que destravar o ajuste, inclusive autorização para corrigir o já gravado. |
| Melhoria | Não "anotamos" nem "não tenho prazo". Pergunte se já pode começar e quais dúvidas de negócio mudam a implementação. |
| "Não achou" | Primeira hipótese: ambiente ou base errada. Diga onde a tela olha, onde o dado está e como testar. Sujeito é o sistema. Sem ironia. |
| Teste preparado | Cenário por API em homologação, conferido agora, negócio de teste reaproveitado. Link do registro com `<id do portal>`. O que fazer é o comportamento novo, não o caminho até a tela. O estágio do teste aparece uma vez. Sem dizer o que não foi testado por dentro. |

## Revisão antes de abrir

1. Cada pergunta e oferta contra os fatos: o que ofereço já existe, foi feito ou foi respondido?
2. Número, lista, causa e estado saem de consulta feita agora.
3. A nova não pede de novo o que já foi respondido nem desmente sem explicar.
4. **Leitor novo:** um subagente barato, sem contexto, lê a conversa e o rascunho e diz o que entendeu, o que faria e o que deduziu. Entendeu errado: corrija e teste com outro leitor novo; depois encurte e teste de novo, até três rodadas. Dispensa só resposta de uma ou duas frases. Procedimento em `references/fresh-reader.md`.
5. Termos internos: `U_`, underline, maiúsculas técnicas, nome de arquivo.
6. Versão anterior errada: a seguinte corrige em uma frase, sem drama.
7. Parece ata, cobrança ou entrega rápida? Corte antes de abrir.
8. A investigação diz se a correção já existe e em que ambiente, a causa, quando nasceu e quem confirmou cada regra. Falta algum? Levante antes de abrir.
