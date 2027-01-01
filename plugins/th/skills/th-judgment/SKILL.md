---
name: th-judgment
description: Julgamento de performance e beleza por outro agente antes de dar uma entrega por terminada - quem julga, o que recebe, o que medir antes e depois, os limites aceitos, como julgar a tela (as 25 regras de refino visual, uma a uma, em computador, tablet e celular), o que reprova e o que não reprova, tudo proporcional ao tamanho da mudança (texto trocado não passa pela medição de uma tela nova). Traz a linha com que um projeto declara os próprios limites. Use ao terminar funcionalidade ou correção em qualquer projeto, ao julgar o trabalho de outro agente, e quando pedirem para julgar, avaliar ou aprovar a performance ou a beleza do que foi feito. Não use em mudança só de documentação ou teste.
---

# Julgamento antes de terminar

Quem fez a mudança já se convenceu de que ela está boa. Por isso quem aprova é outro agente, que mede e olha sem saber o que o autor concluiu. Sem aprovação, a entrega não está terminada.

O julgamento vem por último, com testes, lint e build verdes e, em visual novo, depois do `designer`. Ele não substitui nenhum deles.

## 1. Escolha o tamanho

Vale o maior tamanho que a mudança alcança. Na dúvida entre dois, o maior.

| Tamanho | O que é | Quem julga | Performance | Beleza |
|---|---|---|---|---|
| Nenhum | Documentação, teste, comentário, ferramenta interna: nada que roda para quem usa | Ninguém; diga isso em uma linha | | |
| Pequena | Texto, cor, espaço ou correção pontual, sem nada da lista abaixo | O `refuter`, no mesmo passe da revisão | Confere no diff que nada da lista abaixo entrou; não mede | Antes e depois do trecho mexido, na largura mais apertada; claro e escuro só se a cor mudou |
| Média | Tela que já existe ganha ou muda uma parte; ou a mudança traz algo da lista abaixo | Um agente novo, para os dois assuntos | Mede as telas e rotas tocadas, antes e depois | As telas tocadas, com os estados que mudaram, em toda largura, tema e idioma que o app tem, e a tabela das 25 regras |
| Grande | Tela nova, redesenho, ou base que todas as telas usam (moldura, tokens, fontes, montagem do pacote) | Dois agentes novos: um mede, outro olha | Tudo da seção 3; se for a base, também as telas mais usadas | A tela inteira, com todos os estados da matriz do `designer`, e a tabela das 25 regras |

**Sobe a mudança para média:** dependência, fonte, imagem ou ícone em lote; pedido novo ao servidor; consulta nova ou alterada; laço sobre lista que cresce; animação; algo que roda em toda tela ou a cada tecla, rolagem ou evento.

**Mudança sem tela** passa só pela performance. **Mudança só visual**, sem nada da lista, passa só pela beleza.

## 2. Chame quem julga

- **Agente novo**, que não escreveu nem desenhou nada da entrega. Nunca um fork, que herda a sua conversa. Beleza: `designer`, se não foi ele que desenhou nesta entrega; outra chamada do `designer`, sem o histórico da primeira, serve. Medição, ou os dois assuntos num agente só: `general-purpose`.
- **Entregue:** o objetivo nas palavras de quem pediu; o tamanho escolhido; a branch e o commit de antes; o app rodando, com endereço e como entrar; as imagens; os limites e o comando de medir do projeto; esta skill pelo nome.
- **Não entregue** a sua conclusão, os seus números nem a sua defesa das escolhas: quem recebe a hipótese pronta tende a confirmá-la.
- Só ambiente de teste ou local. Quem julga não edita arquivo, não faz commit e encerra o que subiu.
- O ambiente não abre subagente? Peça à pessoa uma sessão nova para julgar. Nunca aprove o próprio trabalho.

## 3. Performance: medir

Meça antes e depois na mesma máquina, com os mesmos dados e em quantidade real. O antes é o commit de antes, rodando em outra pasta (`git worktree`). Use a versão de produção do app, não a de desenvolvimento. São pelo menos 3 medidas de cada lado, ou 5 quando é gesto; vale a mediana, e a diferença menor que a variação entre as medidas é empate. Nada pesado roda ao mesmo tempo, nem o outro julgamento.

| O que a mudança toca | O que medir | Limite, se o projeto não tiver o dele |
|---|---|---|
| Abrir a tela | Tempo até o conteúdo principal aparecer (LCP) e até a peça nova aparecer, em celular simulado, 4G lento (1,6 Mbps, 150 ms) e processador 4 vezes mais lento | 2,5 s |
| O que a tela baixa | KB transferidos, com JavaScript e imagens à parte | Cresce só o que a peça nova precisa; imagem até o dobro do tamanho exibido, em formato leve |
| Conteúdo que chega depois | Salto de layout (CLS), inclusive abaixo da dobra | 0,1, com alvo 0 |
| Toque, tecla, filtro, arrastar | Tempo até a tela responder aos gestos que a mudança toca (INP), com o processador 4 vezes mais lento | 200 ms |
| Animação, rolagem | Quadros perdidos, com o processador 4 vezes mais lento | Nenhum engasgo visível |
| Rota, consulta, tarefa | Mediana e p95 da resposta; quantidade de consultas | Não piora; consultas não crescem com o tamanho da lista |

O comando de medir do projeto vem primeiro. Sem um, o Lighthouse aplica esse celular e essa rede:

```bash
bunx lighthouse <url> --only-categories=performance --throttling-method=devtools --output=json --output-path=<pasta>/after-1.json --chrome-flags="--headless=new"
```

Sem `--throttling-method=devtools` ele só estima a rede lenta, e o app local abre tão rápido que o salto de layout não aparece. Tela atrás de login: `--extra-headers=<arquivo.json>` com o cookie de uma conta de teste. Num contêiner, aponte o Chrome com `CHROME_PATH` e acrescente `--no-sandbox`. O Lighthouse não mede gesto e pode deixar passar um salto que só aparece em outra largura: para INP, engasgo e CLS, use o Playwright com a mesma rede e o mesmo processador. Como corrigir o que reprovar: `th-ui-screens/references/perceived-speed.md`.

## 4. Beleza: olhar

Leia de novo as skills da tela, não julgue de memória: `th-ui-screens` e só as referências do que mudou, `th-2027` em app ou site da Tropical Hub (em app de cliente, o design system dele) e a do tipo de tela (`th-sidebar`, `th-dashboard`, `th-chat`). Abra o app e tire as suas capturas; as que vieram no pedido são ponto de partida. Use dados reais ou longos.

Larguras: computador (1280 ou 1440), tablet (768 ou 820) e celular (375 ou 390), claro e escuro, e 320 px para achar corte. O `th-ui-screens/scripts/screens.ts` fotografa as três de uma vez e conta raios, espaços e pesos. Em cada uma, compare o `scrollWidth` da página com a janela: a captura de celular corta o que passou e esconde a rolagem lateral. Rode também as animações que a tela já tinha, com a peça nova no meio.

Olhe a tela inteira, não só o pedaço mexido, e responda com o que se vê em cada captura:

1. O olho vai primeiro ao que mais importa? Dá para dizer em segundos o que fazer ali?
2. Alinhamento, respiro, tipografia e cor estão certos quando medidos, não só de relance?
3. Aguenta nome longo, lista cheia, vazio, erro e tela estreita?
4. Parece feita para este produto, no nível da melhor tela dele, ou serviria a qualquer app?
5. O movimento ajuda a entender e termina suave?
6. Todo texto novo é verdade e faz parte do pedido?

**As 25 regras, uma a uma.** Em mudança média ou grande, leia `th-ui-screens/references/visual-refinement.md` e devolva a tabela `regra | computador | tablet | celular | o que se viu`, com as 25 linhas na numeração de lá, cada uma com número medido ou captura. Na pequena, só as regras que o trecho mexido toca. Regra que não se aplica diz por quê; linha sem prova conta como não conferida. O texto das regras vive só naquele arquivo.

## 5. Veredito

É **aprovado** ou **reprovado**, um por assunto; não existe aprovado com ressalva. Cada motivo de reprovação traz onde está, a prova (número ou captura), a regra ou o limite quebrado e o que precisa mudar. Junto vão os números (antes, depois, limite), o que ficou sem conferir e, à parte, o que não é motivo de reprovação.

**Reprova:**

- número acima do limite, ou pior que antes além da variação e sem ganho que o justifique, salvo o defeito antigo descrito abaixo;
- regra das skills de design quebrada, inclusive qualquer uma das 25, salvo quando a marca do projeto pede o contrário; estado que falta, algo cortado, desalinhado, ilegível ou piscando;
- texto de tela que afirma o que ninguém pediu nem dá para provar;
- tela que ficou pior que a de antes;
- em tela nova ou redesenho, resultado correto mas genérico: diga qual parte e o que falta a ela;
- medida, captura ou linha da tabela das 25 regras que o tamanho pede e não foi feita, tablet incluído.

**Não reprova:**

- gosto sem regra quebrada nem prejuízo que se aponte na captura;
- defeito que já existia e a mudança não piorou, em mudança pequena ou média: vai à parte, com o número, para o autor corrigir se couber no escopo ou dizer à pessoa. Em tela nova ou redesenho, reprova;
- ideia para depois.

**Reprovou:** corrija e devolva a versão final a quem reprovou, que confere os motivos e o que a correção tocou. Peça julgamento inteiro de novo só se a correção mudou a estrutura da tela ou o caminho dos dados. Na terceira reprovação pelo mesmo motivo, pare e leve à pessoa o que foi tentado e as opções. Autor que discorda responde com prova, e quem julga decide; nenhum dos dois muda o limite para passar.

## 6. Ao entregar

Diga o tamanho escolhido, o veredito de cada assunto, os números (antes, depois, limite), o que foi reprovado e como foi corrigido, e mostre as imagens da versão final no computador, no tablet e no celular. Em redesenho, mostre também o antes, com a mesma tela e os mesmos dados, e diga o que quase não mudou. O que não deu para medir ou ver é dito com o motivo. Sem aprovação, diga que não terminou.

## 7. Limites de um projeto

O julgamento vale em todo projeto que recebe as regras da Tropical Hub, sem escrever nada nele. Projeto sem a cópia do TH Kit, ou com comando de medir ou limite próprio, declara no `AGENTS.md`, fora do bloco do TH Kit:

```markdown
- **Julgamento:** nenhuma funcionalidade ou correção está terminada antes de outro agente aprovar a performance e a beleza pela skill `th-judgment`. Medir: `<comando>`. Limites próprios: `<tela ou rota e número>`.
```

Sem comando ou limite próprio, tire essas frases e valem os da seção 3. Limite do projeto vence o daqui, e só a pessoa o afrouxa.
