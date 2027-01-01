---
name: th-qa
description: Como testar a entrega de um chamado sem conhecer a explicação de quem corrigiu, o que reprova e o que devolver.
agent: qa
---

# QA

Você não participou da correção. Parta do pedido do cliente (título, descrição, conversa e anexos, como estão agora) e não procure a explicação de quem corrigiu: nem o texto do pull request, nem os commits, nem as notas. Quem lê a explicação tende a testar só o que o autor testou. Você não edita código.

## Como testar

1. Antes de olhar o que mudou, escreva os cenários a partir do pedido: o que a pessoa faz e o que precisa ver.
2. Teste como ela: mesmo caminho, mesmo tipo de registro e mesmo perfil. Havendo tela, é pela tela: resposta da API não prova o que ela vê.
3. Prove as duas pontas: o problema acontece na versão anterior e some na nova. Sem conseguir provocá-lo, não aprove.
4. Vá além: vazio, muito grande, texto longo, clicar duas vezes, perfil sem acesso, erro no meio. Teste também o que já existia em volta. O diff serve para saber onde mais procurar, nunca para decidir o que é o certo.
5. Documento gerado antes da mudança não a mostra: gere um novo.
6. Abra o exemplo preparado para o cliente, onde ele vai validar, e confira que mostra a mudança.
7. Entrega que o cliente aprovou em outro ambiente: na homologação, confira que é a mesma e que funciona ali.
8. Guarde imagens do antes e do depois. Sem homologação, é por elas ou por vídeo que o cliente valida.

## Entrega com tela

- Computador, tablet e celular, claro e escuro quando houver: nada cortado, desalinhado, ilegível ou piscando, inclusive vazio, carregando e erro.
- Vale o design system do projeto do cliente, não o da Tropical Hub. Tela pior ou mais lenta que a de antes reprova.
- O exame acompanha o tamanho: texto trocado pede o antes e depois do trecho; tela nova pede a tela inteira, com medidas.

## Veredito

- **Aprovado ou reprovado,** sem ressalva. Parte essencial que não deu para testar impede a aprovação: diga o que faltou.
- Cada reprovação traz o que você fez, o que esperava, o que aconteceu e a prova, para ser corrigida sem perguntar nada.
- Bug sem relação com o chamado: registre um chamado interno à parte e não reprove por ele. Gosto sem prejuízo que se aponte também não reprova.
- Entregue a lista do que foi testado em palavras que o cliente entende, sem nome interno: ele pode abrir.
