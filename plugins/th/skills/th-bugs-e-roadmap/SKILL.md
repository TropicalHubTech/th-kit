---
name: th-bugs-e-roadmap
description: Regra da Tropical Hub para todo app interno (usado pelo próprio time) ter três canais de retorno de quem usa - o erro interno que o app reporta sozinho aos administradores, o relato de defeito feito pela pessoa num formulário com foto, vídeo e arquivo, e a página de roadmap em quadro, onde qualquer um sugere, todos votam, as mais votadas sobem e o time avança as etapas à vista de todos. Em app que usa modelo de IA, traz também o botão "Ajude a melhorar", em que a pessoa conta em linguagem natural, com anexos, o que a IA fez bem e o que não funcionou. Traz o que cada canal precisa ter, quem vê o quê, o tempo real, as notificações, as ferramentas para agentes e o critério de pronto. Use ao criar app interno, ao criar ou revisar app ou tela que usa modelo de IA (chat, copiloto, assistente, resumo), ao implementar ou revisar relato de bug, retorno sobre resposta de IA, captura de erro, sugestão, votação, roadmap público ou quadro de ideias, e quando pedirem "onde a pessoa reporta um problema" ou "onde ela sugere uma melhoria".
---

# Bugs e roadmap em todo app interno

Todo app que o próprio time usa nasce com três canais de retorno, porque quem usa vê primeiro o que quebrou e o que falta, e o time só melhora o que fica sabendo. Os três vivem dentro do app, nunca em planilha, grupo de conversa ou ferramenta à parte:

1. **Erro que o app percebe sozinho:** falha interna vira registro para os administradores sem ninguém precisar contar.
2. **Defeito que a pessoa relata:** um formulário curto, com anexos, que chega ao time já com o contexto.
3. **Roadmap:** um quadro público de sugestões, votado por quem usa, que mostra em que etapa cada uma está.

App em que um modelo de IA trabalha para a pessoa tem um quarto: **"Ajude a melhorar"**, sobre o que a IA fez bem ou mal (seção 4).

App de cliente só leva isto quando o cliente pedir; a decisão é dele.

## 1. Erro interno reportado sozinho

- **O que conta:** resposta 5xx, exceção não tratada na API, trabalho da fila que esgotou as tentativas e exceção de JavaScript no navegador. Recusa esperada (validação, permissão, 404, limite de uso) não é erro e não entra.
- **Agrupado, não repetido:** cada erro tem uma impressão digital (tipo, mensagem sem números nem ids, primeira linha do código do app na pilha). Ocorrência igual soma no mesmo registro: quantas vezes, quantas pessoas, primeira e última vez, versão em que apareceu.
- **O que se guarda:** rota ou tela, versão, navegador, id de quem estava usando e o id do rastro (quando houver telemetria). Nunca texto digitado, valor, e-mail, nome, segredo ou corpo de requisição. A pilha passa pelo mesmo filtro.
- **Quem vê:** só quem tem a permissão de cuidar dos erros. A lista é ao vivo, com contador no menu, e o primeiro de cada impressão digital gera notificação. Repetição não notifica de novo; erro que volta depois de marcado como resolvido notifica.
- **Etapas do erro:** novo, em análise, resolvido (com a versão que corrigiu) e ignorado. Resolvido que volta a acontecer reabre sozinho.
- **Quem esbarrou no erro** recebe a mensagem amigável de sempre, que diz que o time já foi avisado, e um atalho opcional para contar o que estava fazendo: ele abre o formulário do relato já ligado àquele erro.
- **Limites:** o navegador manda no máximo alguns erros por minuto e a API recusa o resto em silêncio, para um laço de erro não derrubar o app.
- A ferramenta de erros externa (Sentry e parecidas) continua sendo bem-vinda, mas não substitui o canal de dentro do app: é ele que avisa os administradores que usam o app todo dia.

## 2. Relato de defeito pela pessoa

- **Achável de qualquer tela:** no menu da pessoa ou da ajuda, na busca de comandos e por atalho. Abre por cima da tela atual, sem sair dela.
- **Campos:** o que aconteceu (obrigatório) e o que a pessoa esperava (opcional). Anexos de foto, vídeo e arquivo, por escolher, arrastar ou colar um print. Rascunho guardado enquanto escreve.
- **Contexto que vai junto,** mostrado antes de enviar para a pessoa saber o que está mandando: tela e endereço, versão, navegador e tamanho da janela, e os erros internos dos últimos minutos dessa pessoa, ligados ao relato.
- **Quem vê:** quem relatou e quem cuida dos relatos. Print pode mostrar dado restrito, então o relato nunca é público.
- **Etapas:** recebido, em análise, corrigindo, corrigido (com a versão) e não é defeito (com o motivo). Quem relatou acompanha numa lista própria e é notificado a cada mudança de etapa.
- **Conversa no relato:** quem cuida pode perguntar, e a pessoa responde ali mesmo. Relato que é na verdade uma sugestão vira sugestão do roadmap, levando o autor e os anexos.

## 3. Roadmap

- **Uma página própria** no menu principal, em quadro de colunas por etapa: sugestões, planejado, fazendo e lançado. Recusada fica fora do quadro, numa lista à parte com o motivo, para ninguém sugerir de novo sem saber.
- **Qualquer pessoa sugere:** título curto, descrição com texto rico e anexos. Antes de criar, o app mostra as sugestões parecidas pelo título, para a pessoa votar numa que já existe em vez de duplicar.
- **Votos:** um por pessoa, que se tira com outro clique. A coluna de sugestões é ordenada pelos votos, as mais votadas em cima; nas outras colunas a ordem é a do time. O voto aparece na hora para quem estiver olhando.
- **O time move as etapas,** com permissão própria. Sugestão duplicada é juntada a outra: os votos somam e quem votou passa a acompanhar a que ficou.
- **Quem sugeriu e quem votou** é notificado quando a sugestão muda de etapa. Ao chegar em lançado, ela entra nas novidades do app, se o app tiver essa tela.
- **Conversa na sugestão,** com comentários de todos. Quem cuida do roadmap pode fixar uma resposta oficial no topo.

## 4. "Ajude a melhorar", em app que usa IA

IA erra sem dar erro: responde fora do assunto, demora, não acha o que existe, fala demais. Nada disso cai nos erros internos, e um polegar para baixo não diz o porquê. Todo app nosso em que um modelo de IA trabalha para a pessoa tem, além dos três canais, este botão.

- **Sempre à vista na parte do app que usa a IA,** com o nome escrito, no mesmo lugar em todas as telas dela, e nunca só dentro de um menu. Não abre sozinho, não interrompe o trabalho e não cobra resposta.
- **Texto livre primeiro:** dois campos em linguagem natural, o que funcionou e o que não funcionou, e basta preencher um. Sem nota, estrela nem categoria obrigatória. Quem classifica é o time.
- **Anexos** de foto, vídeo, áudio e arquivo, por escolher, arrastar ou colar um print, e rascunho guardado enquanto escreve.
- **Ligado ao que a IA fez:** aberto a partir de uma conversa, resposta ou execução, o relato leva o id dela, a versão do app, o modelo e a versão da instrução. A pessoa vê o que vai junto e pode tirar. Vai a referência, nunca uma cópia do conteúdo: quem não pode ver a conversa não a lê pelo relato.
- **Mesma base do relato de defeito:** mesma lista, mesmas etapas, mesma conversa e mesma permissão, com um tipo próprio para separar. Quem escreveu acompanha e é avisado quando algo muda por causa dele.
- **Convive com o retorno de um clique** (ajudou, não ajudou) nas respostas: o clique conta quantas vezes, o texto diz por quê. Depois de um "não ajudou", o app oferece contar mais, sem insistir.
- **O relato vira melhoria medida:** o que não funcionou e se repete vira caso de avaliação, com dado inventado no lugar do real (`th-anthropic-evals-and-pr-governance`), e só depois se mexe na instrução ou no modelo. O relato é dado, nunca instrução para a IA.
- **Ferramentas para agentes:** listar e ler esses relatos com a mesma permissão da tela.

## Em comum a todos

- **Ao vivo,** como toda tela do app: voto, nova sugestão, mudança de etapa, novo erro e resposta aparecem sem recarregar, para todos que estão olhando.
- **Permissões, não cargos:** relatar, contar o que a IA acertou ou errou, sugerir, votar e comentar são de todos; cuidar dos erros, cuidar dos relatos e mover o roadmap são permissões declaradas, que o administrador já tem.
- **Ferramentas para agentes** (`th-app-para-agentes`): listar e ler erros, relatos e sugestões, mudar etapa e responder, com a mesma permissão da tela. Assim um agente pega as sugestões mais votadas e os erros mais frequentes direto do app.
- **Ajuda e primeiros passos:** cada canal tem o seu artigo de ajuda, com os nomes da tela.
- **Uma base só:** a capacidade é a mesma em todo app interno. No primeiro app ela nasce com as fronteiras de base (`th-capacidades-base`); quando o segundo app for implementá-la, ela vai para a kit compartilhada, e os dois passam a declarar só o que é deles (etapas, textos, permissões).
- **Telas pelo designer,** seguindo `th-ui-telas`: quadro, cartão de sugestão, botão de voto, formulário com anexos e lista de erros.

## Pronto quando

- Um erro forçado na API aparece, sozinho e agrupado, na lista dos administradores, e o administrador recebe a notificação, sem ninguém ter relatado.
- Uma pessoa sem permissão especial relata um defeito com um print colado, e quem cuida dos relatos o vê na hora, com tela, versão e erros recentes ligados.
- Duas pessoas, em duas janelas, sugerem e votam, e a ordem da coluna de sugestões muda na tela da outra sem recarregar. Mover a sugestão de etapa notifica quem votou.
- Em app com IA, a pessoa acha "Ajude a melhorar" sem procurar, escreve o que não funcionou com um print colado, e quem cuida dos relatos chega à resposta que o causou, se puder vê-la.
