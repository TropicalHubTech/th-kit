# Vários agentes, ensino e trabalho fora da conversa

Leia quando o app tem mais de um agente, quando a pessoa corrige o agente ou dita uma regra, e quando um pedido no chat dispara uma tarefa ou execução que vive em outra parte do app.

## 1. Mais de um agente

- **A porta padrão é um agente só.** Ele recebe o pedido e chama o especialista por trás, como um passo do plano; quem pergunta não precisa saber para quem.
- **Falar direto com um especialista é certo quando a pessoa o trata como alguém:** os agentes são o próprio assunto do app (ela configura, ensina e acompanha cada um), o especialista alcança, lembra ou decide coisas que os outros não, ou ela vai ter com ele uma conversa de várias voltas. Ali cada agente tem página própria, com as conversas, o que alcança, o que aprendeu e o que está fazendo.
- **Quem fala está sempre claro.** Cada agente tem nome e sinal próprios. O cabeçalho mostra com quem é a conversa; o placeholder diz o nome dele; havendo mais de um na mesma transcrição, nome e sinal abrem cada grupo; na lista, o sinal aparece na linha quando a lista mistura agentes. Cor não é o único sinal.

### Passagem

Comparadas três soluções: o especialista trabalhar por trás e devolver ao mesmo agente, a conversa passar para ele, e abrir conversa nova. **Trabalhar por trás é o padrão,** porque não muda com quem a pessoa fala; **a conversa passa** quando ela vai continuar com o especialista; conversa nova só a pedido, porque perde o fio.

- **A passagem é uma linha na transcrição:** de quem para quem, por quê, e o que foi junto (o pedido, os registros do contexto), que se pode abrir. Voltar é um gesto.
- **A permissão não viaja.** Quem recebe age com o próprio alcance; o que não alcança, ele diz. Proposta pendente continua sendo de quem a fez, com o nome dele no cartão.
- **A pessoa chama outro agente** com `@`: menção vale para aquela mensagem; trocar o dono da conversa é uma ação explícita.

## 2. Ensinar o agente

Comparadas três soluções: guardar em silêncio com um aviso, propor guardar dizendo onde vale, e só uma tela de configuração. **Propor guardar:** memória silenciosa aprende o que era exceção e a pessoa só descobre pelo erro; só configuração obriga a sair do trabalho e ninguém volta para escrever.

- **Reconhece na hora:** correção do que o agente fez, ou frase que vale daqui para a frente. Ele refaz o que foi pedido e, junto, oferece guardar. Ajuste de uma vez só não vira oferta.
- **A oferta é um cartão pequeno** com a regra reescrita numa frase, editável, e onde vale: só esta conversa, este registro (este cliente, este projeto), sempre para mim, ou para todos. O menor alcance que serve vem marcado. Guardar ou dispensar são um toque, e dispensada não volta.
- **Só esta conversa não pede nada:** vale como contexto. **Para todos** exige permissão de quem responde pelo agente; sem ela, vira sugestão que alguém aprova. Quem pode ensinar o quê é decisão de negócio.
- **Conflito com regra que já existe** mostra as duas e pede para escolher.
- **O que foi aprendido tem lugar à vista** (no acesso, ou na página do agente): cada regra com o texto, onde vale, quem ensinou, quando e a conversa de origem; editar, desligar e excluir. Vale na hora para os outros abertos.
- **Quando uma regra mudou a resposta,** o turno diz qual, com o link. É assim que se descobre a regra errada.
- **Nunca guarda sozinho,** e nunca guarda segredo nem dado pessoal que não precisa. Regra guardada é instrução dentro do que o agente já pode: não amplia acesso nem dispensa aprovação.
- **Regra só é oferecida se o app a aplica de verdade.** Sem onde guardar e usar, o agente diz que vale só nesta conversa.

## 3. Trabalho que roda fora da conversa

Quando o chat abre uma tarefa ou uma execução de minutos em outra parte do app, **o estado mora num lugar só: no registro dela.** A conversa não guarda cópia nem narra por conta própria.

- **Cartão vivo na transcrição,** ligado ao registro: nome, estado, etapa, tempo decorrido e abrir. É o mesmo componente e a mesma fonte da tela de execuções, com os mesmos rótulos de estado.
- **As ações do cartão** (parar, aprovar, responder) agem no próprio registro; feitas numa tela, mudam na outra. Decisão pendente lá aparece na conversa como a mesma proposta, e conta como aguardando a pessoa.
- **A conversa segue livre** enquanto ele roda: a pessoa pode perguntar outra coisa, e perguntada sobre o trabalho, o agente lê o estado atual.
- **Ao terminar, o resultado volta como um novo turno** no fim da conversa (o que saiu, o que falhou, os links), marca não lida e avisa uma vez, mesmo com o chat fechado. O cartão antigo passa ao estado final no lugar.
- **A execução aponta de volta** para a conversa que a pediu.
- **Registro excluído ou sem permissão:** o cartão diz isso; não repete o último estado como se valesse.
- Muitos trabalhos ao mesmo tempo viram uma linha com a contagem acima do composer, que abre a lista.
