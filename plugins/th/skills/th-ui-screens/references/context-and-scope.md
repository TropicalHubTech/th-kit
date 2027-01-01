# Contexto: escolher de quem é o que se vê

Quando um sistema guarda trabalho de vários clientes, projetos, lojas, unidades ou espaços, quem o usa quase sempre está pensando em um deles de cada vez. Um seletor de contexto deixa a pessoa escolher um, vários ou todos, e o app inteiro passa a mostrar só o que é deles. Isso substitui a lista desses registros pendurada na barra lateral, que cresce sem fim e empurra o resto do menu para baixo.

## Quando ter

Decida no começo do projeto, e registre a decisão no `AGENTS.md` dele.

- **Tem seletor** quando as três coisas valem: o dado pertence a um dono claro (cliente, projeto, loja); há ou haverá mais que um punhado de donos; e a pessoa trabalha num dono de cada vez por um bom tempo (o coordenador da conta, o gerente da loja).
- **Não tem** quando há um dono só, quando a pessoa sempre precisa ver todos juntos (fila única de atendimento) ou quando o dono é só mais um filtro de uma tela (aí é filtro daquela tela).
- **Espaço de trabalho isolado** (dados que nunca se misturam, permissão diferente em cada um, como organizações num produto vendido a várias empresas) é outra coisa: é troca de espaço, um de cada vez, com a sessão e as permissões daquele espaço. O seletor deste documento escolhe dentro do que a pessoa já pode ver.

## Onde fica e como se usa

- **No topo da barra lateral,** logo abaixo da marca, sempre à vista, com o nome do que está escolhido (o primeiro e um "+N" quando são vários). No celular, onde a barra lateral vira gaveta, fica no alto da página.
- **Um, vários ou todos.** A opção de todos vem primeiro e é o padrão. Marcar um a partir de todos escolhe só aquele; desmarcar o último volta a todos. Com muitos donos, busca no topo da lista; com poucos, sem busca.
- **O clique faz o que diz.** O resultado de marcar é sempre o que foi marcado, mesmo quando isso coincide com todos (há um dono só, ou a pessoa marcou um por um). Nunca troque a escolha da pessoa por "todos" sozinho: com um dono só, a escolha fica impossível e o clique parece não fazer nada. Só a opção de todos volta a todos.
- **Lembrado por pessoa,** e de volta igual ao reabrir. Dono arquivado ou removido sai da escolha sozinho; se não sobrar nenhum, volta a todos.
- **Mudar o contexto muda a página de trás na hora,** sem recarregar e sem perder a rolagem do que continua na tela.

## O que segue o contexto e o que não segue

- **Segue:** listas, quadros, relatórios, totais e contadores do trabalho dos donos (projetos, tarefas, horas, contratos, histórico de valores ligado a eles). O que não pertence a dono nenhum (salário, meta da empresa) continua aparecendo no histórico.
- **Não segue:** cadastro de pessoas, cargos, configurações, feriados, a lixeira, as chaves, os avisos da própria pessoa, o cronômetro e a busca global. A busca global acha tudo o que a pessoa pode ver, porque é por ela que se encontra o que está fora do contexto.
- **Escreva a lista do que não segue** no documento do projeto. Quem fizer uma tela nova decide de que lado ela fica, e o padrão é seguir.
- **Link que aponta para fora do contexto abre mesmo assim.** Aviso, link copiado e busca levam ao registro, que aparece normalmente. O contexto filtra listas e não esconde o que foi pedido pelo endereço.
- **Criar já vem no contexto:** com um dono escolhido, o formulário de criar já vem com ele preenchido. Com vários, vem vazio.
- **Tela vazia por causa do contexto diz isso** e oferece ver todos, com desenho próprio, diferente da tela vazia de quem nunca criou nada.

## Regras de dado

- **O contexto não é permissão.** Ele filtra o que a pessoa já pode ver; quem pode ver o quê continua decidido no servidor. A escolha guardada não abre nada.
- **O filtro do servidor recebe os donos escolhidos,** validados (ids, com limite de quantidade) e com o erro por campo, para relatório pesado e histórico não trafegarem tudo para filtrar na tela.
- **Ao vivo:** o que outra pessoa cria dentro do contexto aparece; o que ela cria fora não aparece, e o contador não muda por isso.

## Conferência

Antes de entregar, confira:

- **Um dono só:** dá para escolher.
- **Muitos donos:** a lista de 100 ou mais tem busca e não estoura a altura.
- **Os gestos de escolha:** escolher todos, vários e um.
- **Link para fora do contexto:** abre o registro.
- **Contexto que esvaziou:** dono arquivado por outra pessoa sai da escolha, sem recarregar.
- **Larguras e zoom:** 320 px, 390 px e zoom de 200%.

Seletor que troca a escolha da pessoa por outra é **must-fix**. Lista de registros que cresce dentro da barra lateral é **should-fix**.
