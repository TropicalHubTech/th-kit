# Repensar o design de um app que já existe

Trocar valores de cor é a parte fácil, e sozinha entrega o app antigo pintado de verde. Repensar é olhar cada tela com a pergunta "o que a pessoa veio fazer aqui?" e usar a marca nova para responder melhor.

## 1. Ver antes de mexer

- Rode o app e capture todas as telas em claro, escuro e celular, com dado de verdade: cheia, vazia, com erro, com texto enorme. É a prova do antes.
- Levante: arquivo de tokens, fontes, logo e ícones, tema de e-mail, cores escritas fora dos tokens, componentes repetidos, telas fora do padrão das outras.
- Leia as regras visuais do repositório. Decisão registrada pelo dono (modelo de barra lateral, desenho de tela vazia, um sinal próprio do produto) fica, até ele mudar.
- Escreva em uma linha por tela o que a pessoa faz ali e o que hoje atrapalha.

## 2. Separar três tamanhos de mudança

| Camada | O que é | Quem decide |
|---|---|---|
| Pele | Tokens, fontes, logo, folha, botão, e-mail, ícone do navegador | Aplique |
| Forma | Hierarquia, respiro, densidade, superfícies, cabeçalho, componentes | Designer propõe, a pessoa vê e aprova numa tela |
| Fluxo | O que aparece, em que ordem, em qual tela | Decisão da pessoa, com opções e recomendação |

Não misture. Uma entrega de pele não reorganiza menu, e uma mudança de fluxo não entra escondida na pele.

## 3. Mostrar direções antes de aplicar

Escolha as duas ou três telas mais usadas e monte de três a cinco direções sobre elas, com o dado real, em uma página que a pessoa abre e compara. As direções diferem em ideia (densidade, peso da superfície verde, papel da folha, hierarquia), não em tom de cor. Todas cumprem `references/app.md`. Recomende uma e diga por quê. Aplique só depois da escolha.

## 4. Aplicar em ordem

1. **Tokens e fontes,** mantendo os nomes do app. Faça a tabela "papel antigo, papel novo" antes; papel sem par é sinal de token que não devia existir ou de papel que falta.
2. **Marca:** logo, folha, ícone do navegador, imagem de compartilhamento, e-mails.
3. **Primitivos:** botão, campo, menu, diálogo, etiqueta, tabela. Arrumado aqui, conserta em todas as telas.
4. **Estrutura:** barra lateral, cabeçalho de página, painel.
5. **Telas,** da mais usada para a menos, cada uma com o antes e o depois.

Cada passo deixa o app inteiro coerente e pode ir ao ar sozinho. Metade nova e metade antiga na mesma tela não vai.

## 5. O que não pode se perder

- Atalho, foco, leitor de tela, rascunho, tempo real e movimento reduzido.
- Os textos: mudança visual não reescreve mensagem.
- Os identificadores que os testes usam.
- O significado das cores: se verde era "resolvido", quem usa todo dia lê a cor antes da palavra. Mudou, mantenha rótulo e ícone.

## 6. Pronto quando

- A conferência de `references/app.md` passa.
- Nenhuma sobra da identidade antiga: procure os hexadecimais, as fontes e os arquivos de logo antigos no código, nos e-mails e nos documentos que o app gera.
- O antes e o depois das telas principais estão lado a lado, e a pessoa que decide viu.
