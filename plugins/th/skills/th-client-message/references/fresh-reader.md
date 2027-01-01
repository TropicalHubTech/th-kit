# Perspectiva de quem lê e leitor novo

Quem investigou não consegue reler como quem não investigou: completa as lacunas sem perceber. Por isso a mensagem é planejada pela cabeça de quem recebe e testada por um agente que nunca viu o caso.

## 1. Antes de redigir: quatro perguntas

Responda para si, em uma linha cada. As respostas não vão para a mensagem nem para o chat.

1. **O que a pessoa já sabe?** O que ela escreveu, o que já respondemos, o que ela vê na tela. Isso não se repete.
2. **O que ela precisa saber para agir ou ficar tranquila?** Só isso é a mensagem.
3. **O que ela não deve saber?** Motivo interno, restrição nossa, dúvida entre nós, dado de outro cliente, o que foi cogitado e descartado.
4. **O que ela vai deduzir?** Do que está escrito e do que falta: "já está em produção?", "o erro foi meu?", "vou ter de refazer?", "tem mais pedido errado?", "quando?". Dedução errada previsível se corrige no texto, com o fato.

**Privado por padrão.** O que ajudou a escrever não é o que se escreve. Contexto, motivo, restrição e deliberação só entram quando mudam o que a pessoa entende ou faz. Omitir não autoriza enganar: se a omissão leva a uma conclusão falsa que a prejudica, diga o fato no nível da tela. Quando o fato omitido for decisão comercial ou risco para o cliente, quem conduz a sessão decide antes do envio.

## 2. Leitor novo

**Quando:** toda mensagem com causa, instrução de teste, pergunta que decide algo, ou mais de um parágrafo. Resposta curta de uma ou duas frases dispensa.

**Quem:** um `general-purpose` em `model: "haiku"`, **novo a cada rodada**. Quem já leu uma versão não serve mais. Ambiente sem subagente: faça as perguntas abaixo numa sessão limpa; sem isso, diga a quem conduz que o teste não foi feito.

**O que ele recebe:** a conversa anterior que a pessoa de fato viu, quem ela é em uma linha (papel e o que usa no dia a dia) e o rascunho. **O que ele não recebe:** a investigação, a intenção da mensagem, o que você teme que esteja confuso, nem rodadas anteriores. Explicar o caso estraga o teste. Ele só lê e responde, sem abrir arquivo nem reescrever.

**O que ele responde**, no lugar da pessoa:
1. Com as palavras dele, o que aconteceu e em que pé está.
2. O que se espera que ele faça agora, passo a passo, e o que ele responderia.
3. O que ele concluiu que não está escrito.
4. O que ficou ambíguo, sem explicação ou com palavra que ele não usaria.
5. O que pareceu desculpa, cobrança, bastidor ou texto de robô.
6. O que poderia sair sem fazer falta.

Nas respostas 4 a 6, peça no máximo dois pontos cada, do mais grave ao menos, e diga que "nada" é resposta válida. Sem esse limite ele inventa crítica até em texto bom, e o ciclo não termina.

**Como julgar:** compare as respostas 1 a 3 com as quatro perguntas da seção 1. Confira também número, nome e data: se ele juntou o dado de um registro com o de outro, o texto permitiu. Entendeu diferente, deduziu errado ou não soube o que fazer é defeito do texto, mesmo que a frase pareça clara para você. As respostas 4 a 6 são opinião: aceite só o que respeita as regras desta skill. O leitor não conhece os fatos nem as proibições, então sugestão dele de acrescentar prazo, detalhe técnico, saudação ou nome interno se recusa.

## 3. Encurtar

1. **Primeiro a clareza:** corrija e teste com leitor novo até ele entender situação, ação e implicação sem perguntar nada.
2. **Depois o tamanho:** corte o que nenhuma resposta usou e teste de novo com outro leitor.
3. **Pare** quando o próximo corte tirar sentido, completude ou naturalidade. Telegráfico também é defeito: a mensagem continua soando como gente.

Teto de três rodadas no total. Se na terceira ainda houver entendimento errado, o problema costuma ser de conteúdo (falta um fato ou uma decisão), não de redação: leve a dúvida a quem conduz a sessão.

Ao abrir a mensagem, uma linha no chat diz quantas rodadas houve e o que o leitor fez mudar. O texto da mensagem continua fora do chat.
