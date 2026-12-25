## Situações, filas de trabalho e telas por papel

Vale para toda tela em que pessoas trabalham itens que passam por etapas e por mais de um papel (cadastro, chamado, pedido, aprovação, análise). Quem usa costuma ser uma equipe operacional com pouco treino: se a tela não diz explicitamente onde está o item e quem precisa agir, a pessoa não acha e volta para a planilha ou para a ferramenta antiga. A tela tem de responder sozinha a três perguntas: **o que está comigo agora, o que voltou para mim e o que já terminou**.

### Situação: uma por item, dizendo de quem é a vez

- **Cada item está em exatamente uma situação de cada vez**, calculada no servidor a partir do estado real (etapa, última decisão, pendências), nunca montada na tela juntando filtros. Situações se excluem: o mesmo item nunca aparece em duas abas ao mesmo tempo para a mesma pessoa. Garanta isso com teste de regra (para cada papel, a soma das abas sem "Todos" não repete item).
- **O nome da situação diz de quem é a vez**, do ponto de vista de quem está olhando, e não o estado técnico. Nome que não diz quem precisa agir (estado genérico de "em análise", "decididos", "processados") confunde, porque não responde "é comigo?". Prefira mais situações bem nomeadas a poucas ambíguas.
- **Sempre existe a situação final**, concluído de ponta a ponta, separada de "decidido por mim". Quem decidiu uma etapa e quem só acompanha precisam ver o item terminar.
- **Volta e resposta são situações próprias**: item devolvido por uma etapa seguinte e item em que a outra parte respondeu uma pendência não se misturam entre si nem com o item novo, porque a prioridade de cada um é diferente.
- **Situação e etapa não são a mesma coisa.** Quando a tela mostra as duas, elas precisam se distinguir à primeira vista (posição, forma ou ícone, não só cor). Duas etiquetas parecidas lado a lado são lidas como repetição.
- **Os rótulos ficam num lugar só** (o pacote de contrato ou um módulo de rótulos), porque o cliente costuma renomear as situações para bater com o painel ou o processo que ele já usa. Nome de situação é regra de negócio: o cliente decide; a tela não inventa.

### Categorias que a pessoa cria: cada uma com ícone e cor próprios

Vale para toda lista de categorias que quem administra cria e nomeia: status, etapa, campo personalizado, opção de um campo, etiqueta, prioridade, tipo, fila. Na tela, essas categorias são reconhecidas pelo marcador antes do nome, não pela leitura. Se várias saem com o mesmo marcador (a mesma bolinha, o mesmo ícone genérico), a pessoa precisa ler cada uma, e o quadro, a lista e o filtro perdem o que os separava.

- **Cada categoria tem ícone e cor editáveis**, no mesmo formulário em que se dá o nome. O padrão do sistema (por grupo, como não iniciada, iniciada e fechada) é só o ponto de partida.
- **Categoria nova nasce diferente das irmãs:** o padrão escolhe o próximo ícone e a próxima cor que ninguém da mesma lista usa. Duas categorias da mesma lista com ícone e cor iguais é defeito, inclusive nas que já existiam antes da regra: a migração que cria as colunas distribui padrões distintos.
- **A cor vem de uma paleta fechada de tokens**, de oito a doze tons nomeados, cada um conferido em contraste no tema claro e no escuro e diferente dos vizinhos também em luminosidade. Não use cor livre (hexadecimal), que quebra o contraste e a identidade.
- **O ícone vem da biblioteca de ícones do projeto, escolhido por busca.** Guarde o nome estável do ícone, validado no servidor contra a biblioteca, e nunca o SVG enviado pela tela. O catálogo inteiro só carrega quando o seletor abre (em um pedaço separado do código), nunca no carregamento da página. Onde a categoria aparece, o ícone chega pronto para desenhar sem baixar o catálogo.
- **O seletor mostra o resultado na hora**: a linha da lista e a pré-visualização já usam o ícone e a cor escolhidos antes de salvar, e a mudança chega ao vivo a quem está com o quadro aberto.
- **O sentido do grupo não se perde:** o ícone e a cor são da categoria, e a forma que diz o grupo (não iniciada, em andamento, fechada) continua legível onde importa, como no filtro "abertas" e no contador. A cor nunca é o único sinal.

### Filas por papel

- **Cada papel vê as abas que fazem sentido para ele**, e o servidor recusa (403) a aba que o papel não tem, não só o menu escondido. Papel que só acompanha (direção, coordenação) não pode abrir a fila e ver nada: ele vê o que está na etapa dele e o que terminou.
- **Contagem por aba** quando a API pode entregar barato; aba sem número esconde o trabalho.
- **Abas visíveis, não escondidas.** Com mais abas do que cabem, prefira um controle que continue mostrando todas as opções e as contagens (abas que rolam, lista lateral) a um seletor fechado, onde a pessoa só vê a opção atual. Se usar seletor, a opção atual e a contagem dela ficam sempre à vista.
- **Ordem padrão de trabalho**: o que é urgente e o que voltou primeiro, depois o mais antigo. Ordenação escolhida pela pessoa sobrepõe a padrão só enquanto ela quiser, e a preferência é guardada **por usuário** (a chave inclui o id da pessoa), nunca compartilhada entre contas que usam o mesmo navegador.

### Colunas e dados por papel

- **Métrica que só faz sentido para um papel fica só para ele.** Um contador de progresso que é ferramenta de trabalho para quem confere item a item parece erro ou cobrança para quem aprova em bloco. Decida coluna por coluna quem precisa daquilo para agir.
- **Dado sensível ou de trabalho de um papel** (documento fiscal, motivo livre, observação interna) só vai na resposta da API para quem tem a permissão; esconder na tela não basta.
- **Área de administração** (catálogos, parâmetros, termos, papéis) só aparece para quem administra, com a mesma permissão exigida em todas as rotas dela, inclusive as de leitura.

### Destaque do que exige ação

- **Item devolvido ou bloqueado ganha destaque proporcional ao que pede**: ao abrir o item, um bloco grande, antes de tudo, com quem devolveu, quando e o motivo completo. Uma etiqueta pequena na lista não basta para quem precisa agir.
- **Urgência é um campo do item**, marcado por quem pode, com motivo opcional curto e registro de quem marcou e quando. Na lista, a marca de urgente fica junto da identidade do item; ela só conta enquanto o item está em andamento (item concluído não sobe para o topo por urgência antiga).
- **Marcas e etiquetas não podem mudar o layout da lista**: entram numa linha própria sob o nome ou num espaço reservado, nunca alargando a coluna a ponto de a tabela trocar de apresentação.

### Ações que dependem de outra pessoa

- **Pedido a outra parte vira ação explícita** (botão na linha e no detalhe) que registra quem pediu e quando, avisa a outra parte e mostra no item que está aguardando. Campo que só existe depois do pedido aparece para a outra parte só quando o pedido existe.
- **Ativação em massa escondida falha.** Se o funcionamento depende de alguém ligar itens em lote (aprovar todos, ativar todos), a pessoa não percebe e conclui que o sistema não funciona. Prefira um padrão que já funcione sem a ativação; se a ativação for necessária, ela é um passo visível com o efeito explicado.

### Aceites, declarações e identificação

- **Aceite é uma ação só.** Marcar uma caixa e depois clicar em confirmar para o mesmo aceite é um passo a mais sem ganho; o botão de aceite registra o aceite (com data, hora e versão do texto).
- **Declaração obrigatória não fica escondida** atrás de "mostrar mais" ou numa caixa pequena perto do botão: ela abre em diálogo com o texto e a ação de ciência, e o envio que depende dela leva a esse diálogo em vez de falhar calado.
- **Texto que o cliente muda com frequência** (termos, declarações, avisos) é editável pelo administrador, com público, versão e novo aceite quando a versão muda; não fica no código.
- **Referência a outra pessoa ou entidade se faz por identificador estruturado** (número de registro com a sua sigla de estado, documento), não só por nome em texto livre, porque nome digitado sai errado e não se confere.

### Revisão

Na revisão de PR ou do designer, é **should-fix**: item que aparece em duas abas, nome de situação que não diz de quem é a vez, falta da situação final, devolução indicada só por etiqueta pequena, métrica de um papel mostrada a todos, preferência de ordenação compartilhada entre usuários e aceite em dois passos. É **must-fix**: área de administração ou dado restrito protegido só na tela, sem a permissão no servidor. O briefing do designer e de quem implementa filas repete esta referência.
