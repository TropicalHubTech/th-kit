# Conversa com gente de fora: caixa de entrada, resposta para conferir e pedido

Leia ao desenhar a tela em que a equipe conversa com cliente (Slack, WhatsApp, e-mail, ticket, portal), a resposta que o agente prepara e uma pessoa envia, o que vai anexado, e a caixa em que alguém faz um pedido. A conversa com o próprio agente está nas outras referências; o texto da mensagem, em `th-mensagem-cliente`.

O erro que custa caro aqui é mandar a coisa errada para a pessoa errada. Toda decisão de desenho responde a duas perguntas: **quem vai ler isto** e **isto já saiu**.

## 1. Lista de conversas

- **Cada linha diz quem pede, de onde, sobre o quê e o que falta de você.** A situação é uma só, em palavras, com cor apenas quando pede ação. O trecho pula a saudação e mostra o pedido.
- **Separe por quem pergunta** (cliente, colega) e ordene pela última mensagem. A contagem do grupo é do que espera a pessoa, não do total.
- **Data e hora andam juntas,** na lista e na conversa. Hora sozinha se lê como de hoje.
- **A marca do cliente ajuda a achar,** pequena, sem cobrir as iniciais ou a foto de quem fala. Colega não leva marca de cliente.
- **Lista e conversa dizem a mesma situação,** pela mesma função no código. Título de um lado e etiqueta do outro com regras separadas acabam se contradizendo.

## 2. A conversa

- **Dois lados:** quem pede à esquerda, a equipe à direita. O lado e a superfície dizem quem fala; nome e foto só entram quando há mais de duas pessoas, no começo de cada grupo.
- **Mensagens seguidas da mesma pessoa se juntam** num grupo com uma hora só, e os cantos vizinhos ficam menores.
- **O cabeçalho é fixo e curto:** quem é, de qual empresa, por qual canal, quem mais vê, e a saída para o canal de origem. A conversa esmaece sob ele em vez de ser cortada.
- **O que veio no canal continua legível:** negrito, lista com recuo, código, menção e link desenhados, nunca com as marcas cruas. Texto comprido recolhe com a ação de ler tudo.
- **Imagem aparece na conversa,** no lugar já reservado pela proporção, em arquivo do tamanho em que é exibida, e abre em tela cheia. Outro arquivo é um cartão com tipo, nome e tamanho, na superfície de quem mandou. Imagem sem nome próprio se chama pelo autor e pela posição.
- **Conversa comprida abre nas últimas mensagens,** com um botão que diz quantas anteriores há. Ao abri-las, a linha que a pessoa lia fica onde estava.

## 3. A resposta que o agente preparou

Comparadas três soluções: o rascunho dentro da caixa comum de escrever, um cartão do agente separado da caixa, e uma folha única com duas partes. Na primeira ninguém sabe o que é do agente; na segunda os olhos vão e voltam entre dois lugares, e um aviso para a equipe parece parte da mensagem. **Uma folha só, logo depois da última mensagem:**

1. **Em cima, o que é só para a equipe,** noutro plano de cor: a situação, o que o agente conferiu (recolhido, com a contagem), o que falta e o botão de pedir ajuste.
2. **Embaixo, o papel: só o que sai.** Começa por quem recebe (marca, nome, se é cliente ou equipe), depois o texto editável, os anexos e as ações.

- **Nenhum aviso, dúvida ou erro entra no papel como se fosse linha da mensagem.** Ele fica na parte de cima ou junto dos botões.
- **O botão de enviar diz para quem.** Dispensar fica longe dele e se desfaz.
- **Uma ação principal por situação.** Se o pedido é trabalho, a principal é criar o trabalho; se não se sabe se a mensagem saiu, a principal é conferir no canal, e reenviar é secundária.
- **O que a pessoa editou é dela:** se o agente refizer a resposta, a versão nova é oferecida, nunca colocada por cima.
- **Com algo por conferir não existe mensagem pronta:** a folha mostra o que falta e recebe o que a pessoa sabe.
- **Resposta que demora pode ter um aviso antes,** editável, no mesmo papel, com a ação de escrever a resposta no lugar dele. Enviar o aviso não encerra a conversa.
- **Quem não pode enviar ainda lê** a resposta inteira, com o motivo e o botão que resolve.

## 4. O que vai anexado

- **O anexo mora no papel,** abaixo do texto, abre para conferir e se tira ali mesmo.
- **Mensagem que promete arquivo só sai com o arquivo.** Se falta permissão para anexar, o envio espera, e a tela diz a permissão que falta, como resolver e a saída de mandar só o texto.
- **Mostre tipo, nome e tamanho** como quem recebe vai ver.

## 5. O momento de enviar

- **Nada muda de lugar no clique.** A folha mantém a altura, os botões viram estado no próprio lugar, e o fundo do papel não muda de cor por o campo estar só de leitura.
- **O rascunho só é apagado quando o servidor confirma.** Falha deixa texto, anexo e foco onde estavam, com o motivo junto dos botões e os botões à vista no celular.
- **Três desfechos, não dois:** saiu, não saiu e não se sabe. O terceiro tem situação, título e ação próprios, na lista e na folha.
- **Antes de enviar, o servidor relê a conversa:** mensagem nova do outro lado segura o envio e aparece para a pessoa.
- **Enter quebra linha; Ctrl ou Cmd+Enter envia.** O que é lido por gente de fora não sai por uma tecla solta.

## 6. Rolagem

- **Quem está no fim continua no fim** quando a resposta chega, a folha cresce, os pontos abrem ou o texto aumenta. Quem subiu para ler não é movido, nem por falha no envio.
- **Só a rolagem da pessoa muda essa condição.** Mudança de altura também dispara evento de rolagem: não a confunda com alguém que saiu do fim.
- **No computador a folha fica presa ao pé;** se a janela é baixa, o texto dela rola por dentro. **No celular ela vem depois da conversa,** inteira, numa rolagem só; se não couber, a tela abre no começo da folha, com a última mensagem acima.
- **O foco do teclado para entre o cabeçalho e a folha,** nunca atrás deles.

## 7. Caixa de pedido

Vale para pedir um trabalho ao agente, abrir um chamado ou descrever uma demanda.

- **Uma caixa e uma frase bastam para começar.** Cliente, prazo e tipo entram como escolha depois, só se o texto não disser, e já preenchidos com o que se entendeu.
- **A caixa aceita o material como ele vem:** texto colado, imagem, arquivo, link.
- **Antes de criar, mostre o que foi entendido** em poucas linhas editáveis: título, cliente, o que será feito.
- **Depois de criar, o pedido vira um objeto que se acompanha:** etapa atual, quem está com ele, o que vem depois, e onde a resposta vai chegar. Para o cliente, a etapa em palavras dele, sem nome interno.
- **Conversa que vira pedido leva a conversa junto,** e as duas telas apontam uma para a outra.

## 8. Privacidade

- **Quem mais vê a conversa está escrito no cabeçalho.** Conversa direta não aparece em lista, busca, resumo ou contagem de outra pessoa.
- **Dado real de conversa não vira exemplo,** captura de tela, teste nem texto de demonstração.

## 9. Conferir

- [ ] Situações: procurando, pronta, por conferir, sem cliente definido, só conversa, pede trabalho, falhou, enviando, não se sabe se saiu, sem conta, anexo sem permissão, aviso antes da resposta, resolvida por outra pessoa.
- [ ] Um texto de uma linha e um de quarenta; nomes enormes; várias imagens; 80 mensagens.
- [ ] A 320, 390, 820, 1366×768, 1440 e 1920, claro e escuro, e celular deitado.
- [ ] A resposta chegando com a conversa aberta: meça a última mensagem e o topo da folha antes e depois, no fim e com a leitura mais acima.
- [ ] O clique de enviar e a falha: zero pixel de salto no clique, quem lia acima parado.
- [ ] Abrir e fechar tudo pelo teclado, com o foco de volta ao gatilho.
- [ ] Desfocada, a captura mostra a última mensagem, a folha e um botão.
