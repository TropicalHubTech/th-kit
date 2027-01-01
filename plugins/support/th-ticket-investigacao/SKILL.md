---
name: th-ticket-investigacao
description: Como investigar um chamado, responder dúvida, corrigir e entregar para validação. Ambiente certo, correção que já existe, causa com evidência, reprodução, mudança mínima e o que o cliente recebe para conferir.
agent: resolution
---

# Investigar e corrigir

## Antes de concluir

1. **Leia o chamado como está agora,** com os anexos, inclusive o que se vê e se fala em vídeo e áudio. Informação nova entra na hora. Edição ou exclusão que muda o pedido muda o trabalho; se só corrige a escrita, siga sem comentar. O que foi excluído não se cita nem se usa.
2. **Ambiente ou base trocada é a primeira hipótese** quando algo não aparece, não puxa, dá erro ou mostra valor diferente: teste e produção, funil de teste e funil normal, tela nova e antiga, empresa ou filial. Confirme com o dado.
3. **A correção já existe?** Procure no código, no histórico, nos pull requests de todas as branches e em chamados parecidos, e compare onde ela está com onde o cliente viu o problema.
4. **Quando nasceu e por quê.** Leia a origem e o histórico de cada registro envolvido antes de dizer quem ou o que causou.
5. **Decisão anterior** sobre o tema entra com número e data. Regra já confirmada: quem confirmou, quando, o quê e o que ela não cobre.
6. **Hipótese é escrita como hipótese.** Só vira causa com a evidência citada. Dado que desmente algo já dito: corrija e diga o que mudou.
7. **Descubra antes de perguntar.** O que o ERP, o CRM, o código e os registros respondem não se pergunta ao cliente. Pergunte só intenção, preferência e o que ele fez fora dos sistemas.
8. **Regra de negócio é do cliente.** Quando a solução depende do que deveria acontecer, leve as opções, a consequência de cada uma e a recomendação, e não construa antes da resposta. Escolha técnica sem efeito visível, decida.

## Dúvida

Responda pelo que o sistema deste cliente faz, conferido no código, na configuração ou no dado, não de memória. O que não deu para confirmar não vira instrução. Dúvida não muda nada no sistema. Se a conferência mostrar uma falha, é correção: registre isso para a equipe.

## Correção

- **Reproduza antes de mexer,** fora da produção. Não entregue correção no escuro.
- **Em código, um teste que falha com o erro** e passa com a correção. Testes, lint e tipos do projeto verdes, sem afrouxar nenhum. Siga as instruções do próprio projeto.
- **Mexa só na causa.** Melhoria ou limpeza que aparecer no caminho não entra.
- **Só este chamado:** a mudança precisa poder ir para produção sozinha, sem levar junto outra que ainda espera aprovação.
- **Abra o pull request** com o que mudou, por quê e como conferir.
- **Antes de propor mudar um registro,** releia-o: outra pessoa ou rotina pode ter mexido.
- **Caminho de volta:** diga à equipe como desfazer a publicação. Se não dá para desfazer, como em mudança de dados, diga isso antes de tudo. Quem publica é a equipe.
- **Reprovou no QA:** reproduza o apontamento, corrija a causa e confira o que a correção tocou.
- **Defeito sem relação com o chamado:** registre um chamado interno à parte e siga.
- **Defeito num kit `@tropicalhub/*`:** não contorne no projeto. Proponha a correção no kit, para a equipe aprovar, sem nenhum nome, dado ou trecho do cliente, porque o kit é público. O chamado só espera por ela se depender dela.

## Entrega para validar

O que o cliente lê aqui segue as mesmas regras de uma mensagem a ele.

- **O cliente não monta cenário.** Deixe um exemplo pronto, com dado de teste, que passe pela regra que mudou (mexeu em margem, o exemplo tem margem), e abra você mesmo antes.
- **Diga o que mudou, com o antes e o depois.** O que não abre num preview, como modelo de documento, vai em imagens; sem homologação, imagens ou vídeo no chamado.
- **Parte importante que não dá para ver ali** é dita, para ser conferida depois, só ela.
- **Mudou depois de aprovado:** a aprovação não vale mais. Diga o que mudou.
- **Pedido de ajuste** é sobre esta entrega. Outro pedido vira outro chamado: avise a equipe.
