# Primeiro uso e ajuda: ninguém precisa perguntar a quem fez

Uma tela intuitiva resolve a primeira vez. Não resolve "como eu faço tal coisa", "por que esse número deu isso" nem "onde foi parar aquilo". E quem responde pelo sistema nem sempre foi quem o construiu. Todo app de uso diário, interno ou vendido, sai com quatro peças: tela que se explica, primeiro uso, primeiros passos por papel e ajuda dentro do app. Decida no começo quais entram e registre no `AGENTS.md` e no `ROADMAP.md` do projeto.

## 1. A tela se explica

Vale para toda tela, antes de pensar em tutorial.

- **O nome diz a tarefa da pessoa,** não a tabela do sistema. O botão diz o que acontece ao clicar. Ação perigosa diz o que se perde.
- **A tela vazia diz o próximo passo** e traz a ação dentro dela.
- **Nada bloqueado sem motivo:** opção desligada diz por quê (sem permissão, falta um dado, depende de outra coisa) e, quando houver, o que destrava.
- **Recusa diz a saída:** cada erro diz o que fazer, no campo certo.
- **Nenhuma função só por atalho, passar o mouse ou clique direito.** Atalho e menu de contexto aceleram o que já tem um caminho à vista.
- **Número que vem de conta mostra a conta:** saldo, total e projeção abrem o detalhe de onde vieram (quais lançamentos, qual regra).
- **Termo do negócio é o mesmo em todo lugar.** A mesma coisa nunca tem dois nomes em duas telas.

## 2. Primeiro uso (boas-vindas)

- **Só quando prepara algo de verdade:** perguntas cujas respostas mudam o app (como quer ser chamado, foto, tema, sons, que avisos receber). Se não há nada a escolher, não há boas-vindas; a pessoa cai direto no trabalho.
- **Uma pergunta por passo,** com o valor recomendado já marcado. Cada resposta fica gravada na hora. Dá para pular uma ou pular tudo, e tudo pode ser mudado depois nas configurações; o último passo diz onde.
- **Aparece uma vez por pessoa,** em qualquer aparelho. Terminado numa aba, some das outras.
- **Termina no trabalho:** a primeira coisa que a pessoa tem para fazer, aberta, ou o início.
- **Teste e automação** marcam as contas de teste como já recebidas, para o primeiro uso não cobrir as telas que estão testando.

## 3. Primeiros passos por papel

O objetivo é ensinar fazendo, não com um passeio de balões.

- **Uma lista curta de ações reais,** de 3 a 6, escolhida pelo papel da pessoa: quem executa aprende a pegar e concluir o próprio trabalho, quem coordena aprende a criar e distribuir, quem administra aprende a convidar e configurar.
- **Fica no início,** depois do primeiro uso, num cartão discreto com a contagem do que falta.
- **Cada item se marca sozinho** quando a pessoa faz a ação de verdade, onde quer que ela a faça (o sistema vê o evento). Ninguém marca à mão, e marcar sem fazer não existe.
- **Cada item tem um "me mostre":** leva à tela certa e destaca, por alguns segundos, o lugar de clicar, sem bloquear a tela, sem escurecer o resto e sem impedir de fazer outra coisa.
- **O destaque some assim que cumpre o papel:** some quando a pessoa usa o que ele aponta (clique, toque, Enter ou espaço) e quando qualquer camada abre por cima do alvo (diálogo, painel lateral, menu, a busca). Ele nunca fica desenhado sobre outra camada, nem pulsando sobre o painel que o próprio clique abriu, apontando para um lugar vazio: destaque que continua depois da ação parece defeito e tira a atenção do que acabou de abrir. Na prática, o primitivo escuta o uso no próprio alvo e confere a cada quadro se o que está desenhado no meio do alvo ainda é o alvo; coberto por alguns quadros seguidos, sai com o mesmo esmaecer do fim natural (uma barra fixa que passa por cima durante a rolagem não conta). Ao entregar, prove clicando no alvo e abrindo uma camada por cima: o destaque não pode estar na captura seguinte.
- **Dá para dispensar a lista toda.** Ela some sozinha ao terminar, com um fecho curto, e não volta.
- **O que já foi feito antes da lista aparecer** (a pessoa já criou tarefa antes) já vem marcado.
- **Ao vivo:** marcado numa aba, aparece marcado nas outras.
- **Nunca passeio de balões em sequência obrigatória,** nem tela escurecida que só deixa clicar onde o roteiro manda.

## 4. Ajuda dentro do app

- **Um artigo curto por assunto,** escrito para quem usa: o que é, como se faz (passos com os nomes da tela), as regras que explicam um número ou uma recusa e as dúvidas comuns. Sem nome interno, sem código, sem história de como foi feito.
- **Sai de cada tela:** um botão de ajuda discreto no cabeçalho abre ao lado, num painel, o artigo daquele assunto, sem sair do que se estava fazendo.
- **Acha-se pela busca:** a busca global (Ctrl+K) acha os artigos pelo assunto e pelas perguntas em linguagem da pessoa, além dos registros.
- **Só o que a pessoa pode fazer:** o artigo esconde o passo que o papel dela não permite, ou diz quem pode fazer.
- **O artigo nasce e muda no mesmo commit** que a tela ou a regra que ele explica. Escreva isso como regra no `AGENTS.md` do projeto, como o `ROADMAP.md`. Ajuda desatualizada engana mais do que ajuda nenhuma.
- **Os artigos são também o manual de quem responde pelo sistema:** a mesma fonte responde à dúvida de quem usa e à de quem dá suporte.

## 5. Novidades e dúvida

- **Novidades:** quando muda algo que a pessoa já sabia fazer (um botão mudou de lugar, uma regra mudou), quem abre o app vê uma vez um aviso curto do que mudou e onde, com link para o artigo. Uma mudança interna que ninguém percebe não vira novidade.
- **Dúvida com contexto:** "Tenho uma dúvida" no menu da pessoa envia a pergunta junto com a tela em que ela estava, o registro aberto e o papel dela, sem pedir que ela explique onde estava. Quem responde vê tudo junto. Dúvida que se repete vira artigo novo ou ajuste na tela, e o ROADMAP registra isso.

## Conferência

- **Uma pessoa nova de cada papel:** completa os primeiros passos sem perguntar a ninguém e sem ler nada fora do app.
- **Cada tela nova:** tem artigo, ou um motivo escrito para não ter, e o botão de ajuda leva a ele.
- **A busca:** acha o artigo por uma pergunta comum.
- **As outras abas:** o primeiro uso e os primeiros passos somem delas ao terminar numa só.

Ajuda desatualizada pela mudança do commit é **must-fix**. Tela nova sem artigo é **should-fix**.
