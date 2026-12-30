---
name: th-canva-semanal
description: >-
  Regras da Tropical Hub para o Canva de alinhamento semanal com o cliente: o Productive é sempre a fonte da verdade, ordem de atualização (Productive primeiro, Canva depois), legenda das bolinhas de status e como editar o design pelo conector do Canva. Use ao atualizar, corrigir ou conferir o Canva de pendências de um cliente.
---

# Canva de alinhamento semanal

## 1. Fonte da verdade: o Productive

O Productive é a fonte da verdade. O Canva é só a vitrine das pendências; ele nunca decide status, prazo nem existência de tarefa.

- **Ordem fixa:** primeiro atualize o Productive, só depois o Canva. Nunca o contrário.
- **Item que está no Canva e não está no Productive:** não deixe assim. Busque no projeto uma task igual ou parecida (inclusive fechadas). Se existir, atualize essa task. Se não existir, crie a task no Productive e só então mantenha o item no Canva. Criar e atualizar task segue `th-productive-tasks`: busca de duplicata, tabela e aprovação do usuário antes de criar.
- **Divergência de status ou de prazo entre os dois:** vale o Productive; corrija o Canva para espelhá-lo. Se o Canva está certo e o Productive está desatualizado, corrija o Productive primeiro (com aprovação) e depois o Canva.
- Antes de editar o Canva, leia o status real de cada item no Productive na hora; não confie na última leitura nem no que já está escrito no slide.

## 2. Legenda das bolinhas

- Roxa: está com o cliente (Productive: Aguardando retorno cliente, Aprovação Cliente).
- Amarela: está com a gente, em andamento (Em andamento, Revisão Interna, Backlog).
- Verde: finalizado (Completo).

Cada linha tem uma bolinha só, a que corresponde ao status atual da task.

## 3. Como editar pelo conector do Canva

- Use as ferramentas do conector do Canva (`read-design` abrindo uma transação, depois `edit-design`). **Não edite pelo navegador com teclado e cliques**: a posição do cursor em texto longo é imprecisa e já corrompeu linhas.
- Troque a bolinha com `find_and_replace_text` usando um trecho único da linha (o final do texto, a bolinha e a data). Confira que o trecho é único antes.
- Aplique com `keep_open`, releia o texto devolvido e a miniatura (nenhuma outra linha mudou, o layout é o mesmo), mostre ao usuário o que muda e salve (`commit`) em seguida, sem pedir permissão de novo: quando o Productive já foi atualizado com a aprovação do usuário, o Canva só espelha essa fonte da verdade e o salvamento está autorizado. Antes de salvar, confira a miniatura e o texto devolvido; se algo divergir do Productive, corrija e só então salve.
- Slides ocultos também entram na conferência.
- Data do título e data do slide: não mude sem pedido; avise o usuário se estiverem desatualizadas.

## 4. Quando atualizar: depois de toda call com o cliente, só com o ok do usuário

- **Toda call de alinhamento com o cliente termina com a atualização do Canva.** Depois da call (e da transcrição, quando houver), o agente levanta o que mudou e **pergunta ao usuário se pode atualizar o Canva**. Sem o ok explícito do usuário na conversa, nada é editado, nem a título de "só deixar em dia".
- **A pergunta traz a proposta pronta:** o que entra de novo (o que foi combinado na call e o que surgiu ou foi feito depois dela), o que muda de bolinha, o que sai e o que fica. Uma tabela curta, para o usuário aprovar ou ajustar de uma vez.
- **Entra no Canva:** pendência nova que nasceu na call, trabalho que fizemos desde a última atualização e que o cliente precisa enxergar, item que passou para o cliente ou voltou para nós.
- **Fica no Canva o que estava em andamento antes da call**, inclusive o que acabou virando verde depois dela: o verde mostra ao cliente o que andou. Só sai item concluído quando o usuário disser que já cumpriu o papel (por exemplo, depois de uma rodada em que o cliente já viu o verde).
- **Ordem:** o Productive é atualizado primeiro (seção 1), depois o Canva, e o Canva é salvo sem novo pedido de permissão, porque a aprovação do usuário já cobriu a atualização do Productive (seção 3).

## 5. Primeira página sempre

- **A página 1 é a que o cliente lê.** Toda pendência, nova ou antiga, entra primeiro nela, com o resto da lista. Continuação em outra página só existe quando a página 1 estiver cheia de verdade, e nunca com item importante (com o cliente, com prazo na semana, novidade pós-call) fora da 1.
- Ordem dentro da página: o que está com o cliente primeiro, depois o que está conosco, e os verdes por último.
- Ao atualizar, confira a miniatura da página 1 antes das outras: a data do título, o conteúdo e o espaço que sobra. Se há espaço sobrando na 1 e item na 2, traga o item para a 1.
