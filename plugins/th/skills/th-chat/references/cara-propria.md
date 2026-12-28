# Cara própria: nenhuma conversa igual à outra

Leia antes de desenhar qualquer tela de conversa, chat, envio ou pedido. As outras referências dizem como a tela se comporta; aqui está como ela ganha uma aparência que só aquele projeto tem. **Não existe layout pronto para copiar, nem o do último projeto.**

## 1. O que é fixo e o que se inventa

| Fixo em todo projeto | Inventado em cada um |
|---|---|
| Os inegociáveis da skill, acesso, estados e desempenho | A composição da tela e onde a decisão mora |
| Marca da Tropical Hub ou do cliente, pelos tokens (`th-2027` ou o tema do cliente) | Qual cor, letra ou superfície da marca faz qual papel |
| Componentes do app (botão, campo, menu, diálogo) | A forma da fala, o ritmo, a densidade, o que marca a troca de assunto |
| Quem vai ler está claro antes de enviar | O gesto visual que faz lembrar da tela |

Dentro de um mesmo projeto as telas são **família:** os mesmos tokens, componentes e gestos, com composição própria para o trabalho de cada uma. Entre projetos, só o que é fixo se repete.

## 2. Método

1. **Olhe o que já existe.** Abra as telas de conversa do projeto e as de outros projetos da casa a que você tem acesso, e anote em uma linha a decisão de cada uma em cada eixo abaixo. Esse é o repertório a não repetir.
2. **Entenda a cena:** quem usa, com que pressa, quantas conversas por dia, o que dá errado, em que aparelho. A cara nasce disso, não de enfeite.
3. **Olhe referências de fora,** de várias áreas, com imagem: ferramenta de atendimento, mensageiro, editor de texto, correspondência impressa, painel de operação. De cada uma anote o princípio que serve, nunca a tela.
4. **Escolha uma ideia que caiba numa frase** e que explique o resto (o que a tela imita do mundo ou do trabalho). Se a frase serve a qualquer produto, ainda não é uma ideia.
5. **Decida os eixos,** diferindo do projeto mais parecido em pelo menos três.
6. **Esboce duas ou três composições** bem distintas e compare com dados reais ou longos antes de refinar uma.
7. **Escreva a ideia e as exceções a esta skill** no README de componentes do projeto, para a próxima tela ser família e o próximo projeto ser outro.

### Eixos

- **Quem fala:** lado, superfície, recuo, margem com nome, cor de linha, peso da letra.
- **Forma da fala:** papel, bolha, bloco sem fundo, citação, registro em linhas.
- **Onde a decisão mora:** folha no pé, coluna ao lado, cartão no meio da conversa, barra que surge.
- **Ritmo e densidade:** correspondência com muito ar, mesa de operação compacta, leitura de documento.
- **Tempo:** divisor, coluna de horas, data na fala, linha do caso.
- **Marca:** onde a cor forte aparece uma vez, onde a letra de título entra, o que fica neutro.
- **Gesto:** uma coisa pequena e própria (como a folha se abre, como a mensagem sai, como o agente trabalha).

Eixo decidido por gosto sem motivo na cena é enfeite: tire.

## 3. Sinais de que repetiu

- Trocando a marca e as cores, a tela é a de outro projeto.
- A ideia não se diz numa frase, ou é "moderno e limpo".
- Os eixos foram copiados de uma referência só.
- Medidas, textos ou componentes vieram colados de outro repositório sem a razão deles.
- A novidade está no enfeite (degradê, brilho, animação) e a composição é a de sempre.

O julgamento (`th-julgamento`) recebe a frase da ideia e as telas do repertório, e reprova a que cair num desses sinais.

## 4. Onde olhar

Pontos de partida, para estudar hierarquia e ritmo. Procure outros a cada projeto: a lista igual leva a telas iguais. Não copie marca, texto nem composição.

- Rascunho de IA revisado antes de sair: [Front](https://www.saasframe.io/examples/front-collaborative-review-of-ai-reply), [Plain](https://plain.com/channels/chat), [Pylon](https://www.usepylon.com/ai-agents/assist)
- Resposta com fontes e caixa de envio: [Intercom](https://www.intercom.com/helpdesk/inbox), [Help Scout](https://articles.helpscout.com/blog/redesigned-inbox/)
- Conversa como documento: [Attio](https://attio.com/platform/ask)
- Equipe e cliente na mesma conversa: [Missive](https://missiveapp.com), [Front](https://front.com/blog/front-inbox-redesign)
- Trabalho de agente no celular e no escuro: [Linear](https://linear.app/changelog/2026-03-12-ui-refresh)

O que se repete nas boas: a conversa é o centro e o resto recua; o envio diz para onde vai e tem um botão forte; a sugestão da IA tem autor e fonte e não se passa por texto digitado; cor só para estado e ação. Site que bloqueia a captura se troca por outro; imagem de referência fica fora do repositório.
