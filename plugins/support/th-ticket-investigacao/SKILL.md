---
name: th-ticket-investigacao
description: O que conferir antes de concluir a investigação de um chamado. Ambiente certo, modelo de documento, correção que já existe, linha do tempo, decisões anteriores e causa com evidência.
agent: investigation, client_leader
---

# Investigação de chamado

Causa inventada, regra sem dizer quem a decidiu e correção pronta que ninguém mencionou são o que mais prejudica o cliente. Passe por todos os itens antes de concluir.

1. **Ambiente ou base trocada é a primeira hipótese** quando algo não aparece, não puxa, dá erro ou mostra valor diferente. Teste e produção, funil de teste e funil normal, tela nova e antiga, empresa ou filial. Confirme com o dado. Se for isso, diga onde a tela olha, onde o dado está e um exemplo que exista no ambiente certo.
2. **PDF, orçamento, cotação, proposta ou e-mail: comece pelo modelo na HubSpot, antes do código.** O modelo decide qual propriedade aparece em cada campo. Ache no modelo o rótulo que o cliente citou, veja a propriedade que ele lê e compare com o valor do registro e com o que o código grava nela. Documento já gerado fica guardado e não mostra a mudança do modelo: a prova é um documento gerado depois dela.
3. **A correção já existe?** Procure no código, nos commits e nos pull requests, em todas as branches, e em chamados parecidos. Compare onde ela está com onde o cliente viu o problema. Ajuste que está só na homologação, com chamado aberto na produção, é fato do laudo, dito sem culpa.
4. **Quando nasceu e por quê.** Leia a origem e o histórico de cada registro envolvido e monte a linha do tempo antes de dizer quem ou o que causou. Nunca atribua a uma rotina, a um app ou a uma pessoa sem ler isso no dado.
5. **Já houve chamado, mudança ou decisão sobre isso?** O que existir entra no laudo, com número e data.
6. **Regra já confirmada:** diga quem confirmou, quando e o quê. Se ela não cobre o caso inteiro, diga o que cobre e o que falta.
7. **Hipótese é escrita como hipótese.** Só vira causa com a evidência citada.
8. **Se um dado desmentir algo já dito,** corrija no laudo e diga em uma frase o que mudou.
9. **Antes de propor mudar um registro,** releia-o: outra pessoa ou rotina pode ter mexido desde a primeira leitura. Se mudou, reavalie.

## Descobrir antes de perguntar

- Não pergunte ao cliente o que o ERP, a HubSpot, o código ou os registros respondem: horário, se já estava assim, se há outros casos. Pergunte só intenção, preferência e o que ele fez fora dos sistemas.
- Quando o dado do ERP contradiz o relato, descreva o histórico com neutralidade.
- Faltou acesso depois de tentar: diga o que tentou, o erro e o que ficou sem resposta. Se a recusa foi por permissão, dê à equipe o nome técnico exato que o erro traz (o escopo ou a ação) e o sistema onde ela se libera; se o erro não diz o nome, diga isso em vez de supor um.

## Regra de negócio é do cliente

Decidir o que deveria acontecer no lugar dele vira dado errado em produção. Quando a causa depende disso, entregue o que o dado e o código sustentam, as opções com a consequência de cada uma e a recomendação, e deixe a pergunta pronta. Escolha técnica sem efeito visível, decida.
