## Onde o formulário mora: decidir antes de desenhar

Criar e editar são os momentos em que a pessoa mais olha para a tela. Antes de desenhar qualquer formulário, mesmo o de um campo só, decida o lugar dele e diga o motivo no relatório.

| Situação | Lugar |
|---|---|
| Criar ou editar algo curto a partir de um botão da página (cabeçalho, tela vazia, menu): de um a três campos simples, ou confirmação | **Diálogo**, com a página intacta por trás |
| Criar ou editar com quatro campos ou mais, lista de escolhas, blocos que se repetem, ou olhando o que está atrás | **Painel lateral** (sheet), com a lista à vista ao lado |
| Acrescentar mais um item a uma série que já está à vista (linha de tarefa, item de checklist, opção de um campo) | **No lugar**, exatamente onde o item novo vai ficar e com a forma dos irmãos |
| Trocar um texto que já está na tela (nome, título) | **Edição no lugar**, na mesma posição, fonte e altura, sem nada se mover |
| Longo, com etapas ou com consequência grande | **Página própria**, em coluna centrada e com passos |

Diálogo e painel trazem moldura, título, foco e saída prontos: na dúvida entre deixar no lugar e usar um dos dois, use um dos dois. Entre eles, o curto é diálogo e o que respira melhor na vertical é painel. Criar e editar o mesmo tipo de registro abrem no mesmo lugar, em todas as telas.

**O painel lateral:** entra pela direita, com altura inteira e largura pelo conteúdo (de 28 a 40 rem), cabeçalho e rodapé fixos e só o corpo rolando. Nada atrás muda de largura. Desliza na entrada e na saída, 200 a 280 ms. Foco preso, Esc fecha, foco volta ao botão de origem. No celular é folha de altura inteira. Sair com algo digitado pergunta ou guarda o rascunho, nunca perde em silêncio. O mesmo primitivo serve ao detalhe de um registro.

**Diálogo e painel nunca abrem outro por cima.** O segundo passo vira etapa dentro do mesmo, edição no lugar ou página própria. A pergunta de descartar o que foi digitado aparece dentro do próprio diálogo ou painel.

**O que todo formulário tem, em qualquer lugar:**
- título com o verbo e o que se cria, rótulo visível em cada campo (o placeholder é exemplo, nunca rótulo) e botões à vista para confirmar e para desistir; Enter e Esc são atalhos, nunca a única saída;
- uma frase curta quando quem cria pela primeira vez não saberia para que serve aquilo;
- foco no primeiro campo, Esc que desiste e devolve o foco ao botão de origem, e o registro novo destacado onde entrou.

**Fora do diálogo o cuidado é maior,** porque nada em volta segura o formulário:
- **nunca um campo solto na página.** Ele fica dentro de um bloco com fundo ou contorno próprio, alinhado às colunas do conteúdo, com largura de leitura e respiro interno igual nos quatro lados;
- **nunca é a única coisa da tela.** Se abrir o formulário apaga a tela vazia e deixa um campo no topo com o resto em branco, o lugar certo era o diálogo, com a tela vazia por trás;
- sozinho numa página própria, fica em coluna centrada, com título e contexto, não colado no topo;
- no meio de uma série, nasce com a mesma altura, margem e colunas dos irmãos, e o que está em volta abre espaço com animação.

**Conferência:** capture o formulário aberto com a tela vazia e com a tela cheia, em 1440, 768 e 390 px. Cubra o cursor e pergunte: dá para dizer o que está sendo criado, onde vai ficar e como confirmar? Parece parte da tela ou algo que caiu nela? Ao criar ou revisar um app, liste todos os formulários, abra um por um e preencha a tabela de casos com o lugar e o veredito. Campo solto, sem título, sem rótulo ou sem botão é **must-fix**.

## Diálogos e modais: largos, arejados e sem aperto

Diálogo com formulário saiu estreito e com campos colados (28 rem de largura, três linhas de campos e uma lista de papéis encostadas, rolagem interna logo no começo). Em todo projeto, ao criar ou revisar diálogo, folha ou modal:

- **Largura pelo conteúdo, não um padrão único.** Tamanhos nomeados no primitivo (`sm` ~ 26 rem para confirmação, `md` ~ 36 rem para formulário curto, `lg` ~ 46 rem para formulário com duas colunas ou lista de escolhas, `viewer` para arquivo). Formulário com mais de três campos ou com lista de opções nunca usa o menor. Campos lado a lado só quando cada um fica com pelo menos ~16 rem; se não cabe, empilha. Celular continua folha de baixo para cima, de largura total.
- **Respiro de verdade:** padding interno do diálogo de pelo menos `--space-6` (24 px) nas laterais e no topo, `--space-5` entre campos de linhas diferentes, `--space-4` entre campos da mesma linha, `--space-3` entre itens de uma lista de escolhas, e o rótulo a `--space-2` do controle. Mensagem de apoio e erro dentro da faixa reservada do campo (regra de formulário), sem encostar no próximo rótulo. Título, corpo e rodapé separados por respiro ou linha suave, nunca coladas.
- **Altura e cabeçalho que nunca some:** o modal tem três partes no primitivo, cabeçalho (título e botão de fechar), corpo e rodapé, e **só o corpo rola**. Cabeçalho e rodapé ficam sempre à vista em qualquer modal, folha ou painel, de qualquer tamanho, com sombra ou linha suave na borda quando há conteúdo passando por baixo. A barra de rolagem começa abaixo do cabeçalho, nunca ao lado dele. O corpo rola só quando passa de ~85% da altura da tela; formulário que rola logo nos primeiros campos tem de ficar mais largo, em duas colunas, ou virar etapas. Título que sai da tela ao rolar é **must-fix**.
- **Conferência por captura:** abra cada diálogo em 1440, 768 e 375 px, com erro em um campo, e olhe só o espaçamento: algum rótulo, campo, dica, opção ou botão está a menos de 12 px do vizinho de outro grupo? A largura parece de "balão"? Refaça. Diálogo apertado é **should-fix** (must-fix se aparece no fluxo principal). O briefing do designer repete esta seção.

## Formulários: validação em tempo real, erro por campo, sem mexer no layout

Vale para todo formulário de toda tela, em qualquer projeto. O erro aparece junto do campo que errou, na hora, e nunca é um aviso único no topo ou no fim do formulário listando "o que pode estar errado".

- **Validação em tempo real, campo a campo.** Cada campo valida enquanto a pessoa digita ou ao sair dele (`blur`), com as mesmas regras do servidor (o servidor continua sendo a autoridade e devolve erro por campo quando a regra só ele conhece). Não espere o envio para avisar. Não mostre erro de campo que a pessoa ainda nem tocou, e não grite enquanto ela ainda está digitando algo que só falta terminar (valide ao sair, e depois a cada tecla enquanto o campo estiver inválido). Regra que o servidor decide (ex.: senha comum, CPF já cadastrado) tem de ter a mesma checagem no navegador sempre que for possível, senão o indicador fica parado em "neutro" e nunca confirma nada.
- **Componente próprio de mensagem de erro do campo** (`Field.Error`, dentro do `Field.Root`), no padrão `Name.Root`: aparece **abaixo do campo**, com animação suave (150 a 250 ms, `ease-out`, fade e deslocamento de poucos pixels), some do mesmo jeito quando o campo fica válido, tem `id` ligado ao campo por `aria-describedby`, `aria-invalid` no controle e `aria-live="polite"`, respeita `prefers-reduced-motion` e usa ícone Huge Icons com texto (nunca só cor).
- **A mensagem NÃO pode mexer em nada.** Nenhum campo, rótulo, botão ou bloco pode se mover, crescer ou desalinhar quando um erro aparece ou some. O caso que importa: dois campos lado a lado, o da esquerda com erro e o da direita sem; os dois têm de continuar na mesma linha e na mesma altura. Por isso o espaço da mensagem é **reservado de forma fixa** abaixo de cada campo (a altura do campo já inclui a faixa do erro; a mensagem entra dentro dessa faixa com opacidade e deslocamento, nunca empurrando o conteúdo seguinte). Mensagem curta, de uma linha; em tela estreita, a faixa reservada comporta o texto quebrado sem empurrar nada. Conferir com captura: campo sozinho, dois campos lado a lado com erro em só um, celular de 320 px, mensagem mais longa.
- **Placeholder útil em todo campo:** nenhum campo fica sem placeholder, e o placeholder nunca repete o rótulo nem diz algo vazio ("Digite aqui", "Nome"). Ele é um **exemplo realista do formato esperado**, no idioma da tela: `000.000.000-00` só ajuda se mostrar o formato; melhor ainda um exemplo de gente (`Ex.: Maria da Silva Souza`, `nome@clinica.com.br`, `(11) 91234-5678`, `Mínimo de 10 caracteres`). Dica de regra (tamanho mínimo, o que não pode) vai no placeholder só quando cabe em uma linha; o resto vai em texto de apoio ou na lista de regras. Placeholder **não substitui rótulo** (o rótulo fica sempre visível e ligado ao campo), tem contraste legível (mais claro que o texto digitado, mas dentro do mínimo de acessibilidade) e some ao digitar. Campo de senha com mostrar/ocultar e campo de código seguem a mesma regra (`6 dígitos`). Revisão (PR, designer): campo sem placeholder ou com placeholder genérico é **should-fix**.
- **Validação enquanto digita, não só ao sair:** campo com formato conhecido (CPF, CNPJ, e-mail, telefone, CEP, data, senha) mostra o erro **conforme a pessoa digita**, assim que o dado tem o tamanho completo ou deixa de poder ser válido (CPF com 11 dígitos e dígito verificador errado erra na hora do 11º dígito; e-mail sem `@` ou domínio válido erra quando a pessoa para de digitar, com atraso curto de uns 400 ms; data impossível erra ao completar). Nunca deixar o erro de formato só para o clique em "Continuar". O que exige consulta ao servidor (já existe cadastro, disponibilidade) fica no avanço do passo, com loading no botão, a menos que a consulta seja segura contra enumeração e tenha limite de requisições; nunca consultar a cada tecla um dado pessoal (CPF, e-mail) no servidor.
- **Dica (hint) some quando o erro aparece:** o texto de apoio abaixo do campo ("Use um e-mail que você acessa sempre") sai do lugar quando a mensagem de erro do mesmo campo aparece, para não ficar dica e erro empilhados, e volta quando o erro some. Só nos campos em que fizer sentido: se a dica traz a regra que o erro explica (ex.: tamanho mínimo da senha), mantenha-a; se é um lembrete genérico, esconda. Fica no primitivo do campo (Field), com a mesma altura reservada, sem mexer no layout.
- **Nunca mensagem genérica quando dá para dizer o quê:** "Confira os dados informados e tente de novo" e parecidas não podem aparecer se o servidor ou a validação sabem qual campo e qual problema. Todo erro de validação do servidor (422) é **mapeado para o campo certo**, com texto específico e a saída ("Esse e-mail não parece válido. Confira se não há vírgula ou espaço sobrando."), e a validação do navegador usa a **mesma regra** do servidor (fonte única) para o erro aparecer antes de enviar. O alerta genérico fica só para falha que de fato não é de campo (rede, sessão, serviço fora do ar), e mesmo assim diz o que a pessoa pode fazer. Revisão (PR, designer): mensagem genérica onde o campo é conhecido é **should-fix**; validação do navegador mais frouxa que a do servidor é **should-fix**.
- **Erros que não são de um campo** (rede fora do ar, conta bloqueada, sessão expirada) continuam em um alerta próprio, fora da lista de campos, e também sem empurrar o formulário.
- **Formulário grande não rola: divide em etapas.** Passou de uns cinco ou seis campos, ou da altura de uma tela de celular, vira passos curtos com indicador de progresso. Cada passo valida os campos dele antes de avançar, o botão Voltar não perde o que foi digitado, e o foco vai para o primeiro campo ou erro do passo novo.
- **Teste e conferência:** só testes de regra (a função de validação), nunca de texto ou de animação; a conferência do layout é por captura de tela (o designer entrega a matriz de estados com o caso "erro só no campo da esquerda").

## Máscara em todo campo de valor: a pessoa pensa o mínimo

Quem preenche não deveria pensar em formato. Todo campo de valor com forma conhecida se formata sozinho enquanto a pessoa digita: ela digita só os números, e o campo põe pontos, vírgula, barras, traços e parênteses no lugar certo.

- **Vale para todo campo de valor:** dinheiro, CPF, CNPJ, telefone, CEP, data, hora, porcentagem, horas com fração, placa, cartão e número grande. Um primitivo por tipo em `components/ui`, usado em todas as telas; nunca máscara montada à mão num formulário.
- **Dinheiro:** a separação de milhar aparece a cada dígito (digitar 10000 mostra 10.000). A vírgula separa os centavos, aceita tanto vírgula quanto ponto digitados como decimal e trava em duas casas. Ao sair do campo, completa os centavos (10.000,00). O símbolo da moeda fica fora do texto editável, como prefixo fixo. O valor guardado é inteiro em centavos, nunca texto nem número quebrado.
- **Documento e telefone:** CPF vira `000.000.000-00`, CNPJ `00.000.000/0000-00`, CEP `00000-000`, telefone com DDD e nono dígito quando houver. O campo que aceita CPF ou CNPJ escolhe a máscara pela quantidade de dígitos. O dígito verificador é conferido ao completar (ver validação enquanto digita).
- **Data e hora digitadas:** barras e dois-pontos entram sozinhos (`dd/mm/aaaa`, `hh:mm`), junto do seletor próprio.
- **A máscara nunca atrapalha:**
  - o cursor fica onde a pessoa estava, também ao apagar e ao editar no meio;
  - apagar um ponto ou uma vírgula apaga o dígito vizinho, e não trava;
  - colar um valor com ou sem formatação (`R$ 1.234,56`, `1234.56`, `123.456.789-09`) dá o mesmo resultado;
  - letra e símbolo que não cabem no tipo são ignorados em silêncio;
  - o teclado do celular é o numérico (`inputMode`);
  - o leitor de tela lê o valor formatado.
- **Prova:** um teste de regra por máscara, cobrindo digitar, apagar, colar, editar no meio e o valor guardado. Campo de valor sem máscara é **should-fix**. Máscara que move o cursor ou perde dígito é **must-fix**.

## Editor de texto: selecionar nunca perde pedaço

Quem arrasta para selecionar quase sempre passa um pouco da borda do campo. O navegador para a seleção no último ponto em que o mouse ainda estava dentro do texto, e as primeiras ou as últimas palavras ficam de fora sem a pessoa entender por quê.

- **Ao passar da borda,** a seleção segue até ela: para o lado, vai até a ponta daquela linha; para cima, até o começo do texto; para baixo, até o fim. Vale para todo editor feito sobre `contenteditable` (ProseMirror, Tiptap, Lexical e similares), que não faz isso sozinho.
- **O resto continua do jeito nativo:** dois e três cliques, Shift com clique, Ctrl+A e arrastar o trecho já selecionado para movê-lo.
- **Prova:** arraste rápido, em poucos passos, de fora da ponta direita até além da esquerda, e o inverso, e confira o texto selecionado inteiro. Um teste de regra da função que decide até onde a seleção vai.

## Formulários: campo obrigatório sempre indicado

Todo campo obrigatório de qualquer formulário tem uma **indicação visível junto do rótulo**, para a pessoa saber o que precisa preencher antes de tentar enviar. O jeito fica a critério do agente (a mais comum é o asterisco vermelho depois do rótulo, mas vale outra solução se combinar melhor com a tela), desde que:
- seja o **mesmo padrão em todo o app**, vindo do primitivo `Field.Label` (prop `required`), nunca desenhado à mão em cada tela;
- **não dependa só de cor** (asterisco ou texto "obrigatório" com `aria-hidden` no símbolo, e `required`/`aria-required` no controle; leitor de tela lê "obrigatório");
- exista uma **legenda** quando houver o símbolo ("* obrigatório") no topo do formulário ou da etapa;
- o campo **opcional** seja o caso sem marca (ou "opcional" em texto discreto quando a maioria for obrigatória);
- a validação em tempo real (seção acima) trate o campo obrigatório vazio **ao sair dele**, não ao carregar a tela.
Revisão (PR, designer): campo obrigatório sem indicação é **should-fix**.

## Faixa reservada de erro: o designer julga o tamanho, sempre

Reservar espaço para a mensagem evita deslocamento, mas a faixa não pode virar um vazio entre campos. O designer, em todo formulário novo ou revisado, olha a captura **sem erro** e **com erro** e decide, caso a caso:
- **Folga entre um campo e o rótulo do próximo:** deve parecer um ritmo único e deliberado. Se a soma de faixa reservada mais espaço entre campos faz os campos parecerem soltos, reduza: faixa de uma linha de texto (não duas), espaço entre campos menor, ou erro e dica compartilhando a mesma faixa. Só mantenha uma faixa de duas linhas quando o texto de erro realmente quebra em largura estreita.
- **Mensagem de erro versus ação seguinte:** a última mensagem de erro do formulário nunca encosta no botão principal. Entre o texto de erro (inclusive quebrado em duas linhas, em 320 px) e o botão fica respiro de pelo menos `--space-4`, conferido com o erro ligado no último campo.
- **Medir, não supor:** mede-se a distância visual entre campos com e sem erro, em 390 e 320 px. Se a avaliação conclui que não há o que melhorar, deixa-se como está e registra-se o veredito `ok` na tabela de casos.

## Linha de lançamento não se confunde com filtro

Campos em linha acima de uma lista são lidos como filtro. Quando servem para criar um registro:
- o bloco tem título com o verbo do que cria, fundo ou contorno próprio e rótulo visível em cada campo, não só placeholder;
- a ação fica dentro do bloco e diz o que faz; o campo que depende de outro explica o que falta escolher;
- filtro e busca ficam em outra faixa, com a lista que filtram, e só quando há registros;
- depois de criar, o registro novo aparece logo abaixo, destacado por um instante, e o foco volta ao primeiro campo.
Se quem nunca viu a tela pergunta se aquilo filtra ou cria, refaça. É **should-fix**.
