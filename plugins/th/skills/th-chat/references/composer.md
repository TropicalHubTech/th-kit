# Composer: a caixa onde se escreve

Leia ao criar ou mudar a caixa de mensagem. Vale junto com `th-ui-telas`: `estados-e-teclado.md` (botão ocupado, foco, IME), `editor-de-texto.md` (menus que nascem do texto, colagem, menção) e `rascunhos.md`. Tudo aqui serve ao chat entre pessoas, menos parar, fila, ferramentas e modelo.

## 1. Forma

Uma caixa só, com borda fina e o maior raio de superfície do app, na largura da coluna, fixa no pé (na conversa nova da página ela começa no centro: `estados.md`). De cima para baixo, e cada faixa só quando tem conteúdo:

1. fichas de contexto e anexos;
2. o texto;
3. barra: à esquerda, anexar (e o menu de comandos); à direita, a escolha de modelo, ditado e o botão de enviar.

- **No máximo quatro controles à vista.** O resto entra no menu do botão de anexar. Compositor cheio de botões faz a pessoa parar para escolher antes de escrever.
- **O foco é da caixa inteira:** a borda escurece e o anel aparece na caixa, não num retângulo dentro dela. Clicar em qualquer área livre da caixa leva o cursor ao texto.
- **O placeholder é curto** e diz o que se pode pedir naquele contexto. Ele não carrega instrução de teclado nem aviso.
- **Sem rótulo de IA, brilho ou degradê na borda.**
- **O texto da caixa começa na mesma linha vertical** do texto da resposta.
- **Fila, plano e avisos acima da caixa** têm a largura e a margem dela e surgem com movimento, sem empurrá-la.
- No celular o placeholder cabe em uma linha, e ícone de aviso vem com palavra.

## 2. Altura

- Começa com uma linha (caixa de uns 96 px na página, contando a barra; 44 px na forma de uma linha só, com o texto entre os dois botões, no chat entre pessoas e no celular).
- **Cresce com o texto até 200 px ou 30% da altura visível,** o que for menor, e depois rola por dentro. Acima disso a pessoa deixa de ver a conversa que está respondendo.
- O crescimento empurra o pé da transcrição sem tirar de vista a última linha de quem está no fim, e não move quem está lendo acima (`resposta-e-ferramentas.md`, rolagem).
- Ao enviar, volta a uma linha no mesmo quadro.
- **O campo nunca é desabilitado** por o agente estar trabalhando, por falta de conexão ou por envio em andamento: escrever é sempre permitido. Desabilitado só quando a pessoa não pode mandar naquela conversa, e aí a caixa dá lugar a uma frase com o motivo.

## 3. Teclado

| Tecla | Faz |
|---|---|
| Enter | Envia; com o agente trabalhando, põe na fila |
| Shift+Enter | Quebra de linha |
| Ctrl ou Cmd+Enter | Envia já, mesmo com o agente trabalhando |
| Seta para cima, caixa vazia | Edita a última mensagem enviada |
| Esc | Fecha o menu; senão cancela a edição; senão, com o agente trabalhando, pede um segundo Esc para parar; senão fecha o painel |
| `/` no começo, `@` depois de espaço | Menu de comandos, menu de menção |

- **Um Esc nunca para o agente.** Ele é a tecla de fechar menu, dica e diálogo, e parar não se desfaz: perde-se o trabalho de minutos. Comparadas quatro soluções: um Esc, um Esc só com o foco no composer, parar e oferecer desfazer, e dois Esc. Um só erra mesmo com o foco certo; desfazer não existe, porque o que foi cancelado só se refaz. **Dois Esc, com o foco no composer:** o primeiro arma (o botão de parar ganha destaque e uma linha no lugar reservado diz para apertar de novo) e desarma em 2 s; tecla segurada não conta. Fora do composer, Esc não toca no agente. O botão de parar age no primeiro clique.
- **No celular e em qualquer teclado na tela (`pointer: coarse`), Enter quebra linha e só o botão envia.** Não existe Shift+Enter ali, e um envio no meio da frase não se desfaz. `enterkeyhint` acompanha o que a tecla faz.
- **Composição de IME nunca envia:** ignore Enter com `isComposing` ou `keyCode` 229 (acentos mortos e teclados asiáticos confirmam a sílaba com Enter; no Safari o evento de fim chega antes da tecla, então confira os dois).
- Com um menu aberto, Enter e Tab escolhem o item, não enviam.
- Dentro de um bloco de código aberto por três crases, Enter quebra linha.
- O foco vai para o composer ao abrir o chat, ao começar conversa nova e depois de enviar; no celular, abrir o chat não levanta o teclado sozinho.

## 4. Enviar, parar e a fila

Há três formas conhecidas de tratar quem escreve enquanto o agente trabalha: travar o envio até terminar, injetar a mensagem na hora no trabalho em curso, e enfileirar. Travar desperdiça o tempo da pessoa; injetar sem pedir muda o rumo de um trabalho por causa de uma frase que era o próximo assunto. **O padrão é a fila, com o envio imediato a um gesto.**

- **O botão tem um lugar só.** Parado: enviar, apagado enquanto a caixa está vazia. Trabalhando e caixa vazia: **parar**. Trabalhando e com texto: enviar (para a fila), e parar passa a um botão menor ao lado, sempre à vista.
- **A fila aparece logo acima da caixa,** uma linha por mensagem, na ordem de saída, com editar, remover e **enviar agora**. Enviar agora entra no ponto seguro seguinte (depois da ferramenta em curso), sem jogar fora o que já foi feito.
- **Editar é na própria linha:** ela vira campo no lugar, com salvar e cancelar, e o que está na caixa não se mexe. Devolver o texto à caixa apagaria ou misturaria o que a pessoa já escreve ali. Se a mensagem sair enquanto é editada, o campo fica, diz que ela saiu como estava e oferece mandar a versão nova ou descartar.
- **A fila é guardada no servidor,** aparece em todas as abas e sobrevive a recarregar.
- **Parar age na hora** (pelo botão, ou pelo segundo Esc): o botão responde no mesmo quadro, o texto já escrito fica, o turno é marcado como interrompido pela pessoa e **a fila fica parada**. Enquanto o servidor ainda encerra o passo em curso, a linha viva diz que está parando, pelo estado do servidor, sem o tempo da resposta. Parar não desfaz o que já teve efeito, e o turno diz o que chegou a acontecer.
- **Fila parada (depois de parar, de falhar, ou por não ter chegado a sair) só sai por enviar agora, uma mensagem de cada vez.** Mensagem nova, pedir de novo e refazer são respondidos sozinhos e não soltam nenhuma. As paradas ficam num grupo à parte das que vão sair sozinhas, com ícone de pausa, a palavra que diz que estão paradas e um botão de enviar com rótulo em cada linha; sem nada rodando, o título do grupo oferece enviar. O título diz por que estão ali: a pessoa parou, ou a mensagem não foi enviada, com o dia e a hora em que foi escrita; com as duas origens juntas, quem diz é cada linha. Desfazer a remoção de uma parada a devolve parada, nunca a envia.
- **Desfazer mora no lugar da ação.** A linha removida diz que saiu e oferece desfazer ali mesmo por alguns segundos, com a mesma altura, sem nada mudar de lugar; o tempo para enquanto o foco ou o ponteiro está no botão. O que o servidor recusa também é dito na linha. O que sairia sozinho é retirado na hora; se já não há resposta em andamento quando a pessoa desfaz, o texto volta para a caixa, sem ser enviado.
- **Nenhum aviso passageiro cobre a caixa de escrever:** ele fica acima dela, na altura que ela tiver com a fila, os anexos e o que mais crescer ali.
- **Clique repetido não duplica:** o id da mensagem nasce no navegador (`base-e-tempo-real.md`).
- **A mensagem aparece na transcrição no mesmo quadro,** com um sinal discreto de enviando. Recusada ou sem rede, fica ali com o motivo e a ação de tentar de novo ou editar; nunca some.

## 5. Anexos e colagem

- **Entram por três caminhos:** botão, arrastar (a área inteira do chat é o alvo, e ela se anuncia durante o arrasto) e colar. Imagem colada vira anexo, com miniatura.
- **Cada anexo mostra o próprio estado:** miniatura ou tipo, nome, tamanho, progresso, e no erro o motivo com tentar de novo e remover. A caixa da ficha já nasce no tamanho final.
- **Tipo, tamanho e quantidade** são recusados na hora da escolha, dizendo o limite, não depois do envio.
- **Enviar com upload em andamento é aceito:** a mensagem sai quando os arquivos terminam, diz que está esperando e oferece segurar; mudar o texto também segura. Arquivo cortado pela rede sobe de novo sozinho e a mensagem continua esperando por ele. Anexo recusado por outro motivo segura o envio e aponta qual.
- **Texto colado muito grande** (acima de uns 5.000 caracteres ou 60 linhas) vira um anexo de texto com as primeiras linhas, com a ação de abrir e a de colar como texto. No meio da caixa ele esconde o pedido; como anexo, pedido e material ficam separados também para o agente, que o trata como dado.
- **Segredo colado** (chave, token, senha, cartão) é avisado antes de sair, com o trecho selecionado no campo, para que digitar já o tire, e um botão de enviar mesmo assim. O mesmo Enter de novo não envia (`estados.md`).

## 6. Menção, comando e ditado

- Menus ancorados no caractere que os abriu, sem roubar o foco, com a busca sem acento, como em `editor-de-texto.md`.
- **`@` traz registros e pessoas** que quem escreve pode ver; a escolha vira um átomo no texto, guardado pelo id, e entra no contexto da mensagem.
- **`/` traz tarefas prontas** nas palavras de quem usa, cada uma com o que ela faz. Comando que a pessoa não pode usar não aparece. Todo comando tem um caminho à vista, no menu do botão de anexar.
- **Ditado** só onde o navegador ou o app dá conta: escreve na caixa, nunca envia sozinho, e mostra que está ouvindo.

## 7. Modelo e esforço

Só quando a pessoa tem uma escolha que muda o que ela recebe. Comparadas: seletor no cabeçalho, seletor dentro do composer e nenhum seletor. **Dentro da barra do composer,** porque a escolha vale para a mensagem que se está escrevendo.

- Um botão de texto, apagado, com o nome da escolha atual; o padrão é o automático.
- No menu, no máximo três ou quatro opções descritas pelo efeito (mais rápido, mais cuidadoso), e o esforço no mesmo menu, nunca um segundo botão.
- A escolha fica guardada por conversa. Opção sem permissão ou sem saldo diz o motivo.
- App que escolhe sozinho não mostra nada.

## 8. Rascunho e sem conexão

- **O texto, os anexos já enviados ao servidor e as fichas são rascunho por conversa** (`rascunhos.md`): trocar de conversa, fechar o painel, recarregar e mudar de aparelho não perdem nada. Conversa nova tem o seu rascunho.
- **O que se digita antes de a conta responder já fica no aparelho,** e vai para a conta quando ela responde.
- **Rascunho que parece ter senha ou chave fica só na aba,** com o texto exatamente como foi digitado e uma linha discreta dizendo isso. Nunca vai para o disco (`localStorage`, IndexedDB): vive no `sessionStorage`, resiste a recarregar, nenhuma outra aba ou pessoa o vê, e some ao fechar a aba ou sair da conta. O rascunho já guardado que passa a parecer segredo tem o registro antigo apagado do aparelho e do servidor nessa hora. O servidor não guarda o texto nem uma versão mascarada dele: devolver outro texto é perder o que a pessoa escreveu. O aviso e o rascunho usam o mesmo reconhecedor.
- **Sem conexão,** a caixa continua escrevendo e a mensagem enviada espera à vista, acima da caixa, dizendo o que espera. **Ela espera só na aba em que foi escrita** e sai sozinha, uma vez só e na ordem, por no máximo 30 minutos. Passado isso, ou com a aba fechada ou recarregada, nada sai sozinho: ao abrir aquela conversa, ela aparece no grupo das paradas como não enviada, com a data, para enviar, mudar ou tirar. Uma mensagem velha que sai sem a pessoa ver chega fora de hora, e uma fila repartida entre abas abre caminho para enviar duas vezes. O que o navegador diz sobre estar com rede só escolhe as palavras; quem diz se a mensagem saiu é a resposta do servidor. O aviso de que o app está sem conexão é um só, o do app; o chat diz apenas o que acontece com a mensagem. A decisão de uma proposta nunca entra nessa fila: sem conexão, os botões ficam indisponíveis com o motivo ao lado.
- Ação rápida tocada na tela (sugestão, botão de um cartão) não apaga o que está digitado.
