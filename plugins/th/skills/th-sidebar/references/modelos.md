# Modelos de barra lateral: escolher antes de desenhar

O modelo da barra é decisão de quem é dono do produto, e decide a cara do app inteiro. Antes de desenhar uma barra nova, ou de trocar o modelo de uma existente, o agente mostra os modelos que fazem sentido para aquele produto e a pessoa escolhe. Depois da escolha, valem as regras de geometria, tokens e conferência da `SKILL.md`.

## Como mostrar os modelos

1. **Escolha de 4 a 6 modelos** do catálogo abaixo que caibam no produto. Cinco é o normal; mais de seis cansa e ninguém compara. Descarte o que não serve (gaveta num painel administrativo, trilho duplo num app com uma área só).
2. **Publique um artefato do Claude** (servidor `claude-artifacts`, chamando o `guide` com intenção de design antes) com cada modelo desenhado de verdade:
   - os tokens, as cores, as fontes e o logo do próprio app;
   - os itens reais da navegação do produto, sem texto de enchimento;
   - um pedaço do conteúdo, para ver a barra em uso.
   Cada modelo tem nome, uma linha dizendo quando ele serve e o que custa (espaço, complexidade, o que muda no celular). Marque o que você recomenda e diga por quê. Dê para alternar entre claro e escuro, e entre largo e estreito, se o app tiver os dois.
3. **Mande o link e espere a escolha.** Não comece a barra por um modelo "provisório". Se a pessoa já disse qual quer, pule o artefato e siga.

## Catálogo

| Modelo | Como é | Quando serve |
|---|---|---|
| Fixa clássica | Coluna colada à esquerda, de cima a baixo, separada do conteúdo por um traço fino | Ferramenta densa, painel administrativo, quando o espaço horizontal vale ouro |
| Abraço (moldura) | A cor da barra ocupa a tela inteira e o conteúdo fica num cartão de cantos arredondados, com uma margem fina da cor da barra em cima, à direita e embaixo: a barra parece contornar o app | App de uso diário que quer cara de produto acabado e calmo |
| Flutuante | A própria barra é um cartão arredondado solto sobre o fundo, com margem em volta; o conteúdo fica plano | Produto com muito respiro e pouca navegação |
| Trilho de ícones | Só ícones, com o rótulo ao passar o ponteiro; abre para a largura cheia quando a pessoa quer | Quem passa o dia numa área só e quer tela larga |
| Trilho duplo | Um trilho de espaços ou áreas e, ao lado, o painel de navegação da área escolhida | Vários espaços de trabalho, ou áreas com muita navegação própria |
| Gaveta | Fechada por padrão; abre por cima do conteúdo e fecha ao escolher | App de tela cheia (editor, mapa, quadro), e todo app no celular |
| Topo com barra contextual | A navegação principal fica numa barra no topo, e a barra lateral só aparece dentro de uma área, com o que é daquela área | Poucas áreas no topo, cada uma com muita coisa dentro |

## Receita do abraço

- **Fundo:** a página inteira tem a cor da barra. A barra não tem borda nem sombra próprias: o contorno é o próprio fundo.
- **Cartão do conteúdo:** margem de 6 a 10 px em cima, à direita e embaixo (um token só, o mesmo nos três lados); à esquerda, ele encosta na barra. O raio é o token de raio de cartão do app. Sombra nenhuma, ou uma de um pixel; o contraste entre o fundo da barra e o cartão já separa.
- **Rolagem dentro do cartão:** a página não rola, quem rola é o cartão. A barra de rolagem fica dentro dele e respeita o raio, e o cabeçalho da página fica dentro do cartão.
- **Camadas por cima** (painel lateral, diálogo, gaveta): cobrem a tela inteira, ou se encaixam no cartão com o mesmo raio. Nunca ficam meio dentro e meio fora.
- **Recolher para trilho:** o cartão cresce para a esquerda no mesmo movimento da barra, sem pular, e a margem continua a mesma.
- **Celular:** a moldura some, o cartão ocupa a tela sem margem nem raio, e a barra vira gaveta.
- **Meça:** a margem igual nos três lados, o raio igual nos quatro cantos e nenhum vão de outra cor entre a barra e o cartão.
