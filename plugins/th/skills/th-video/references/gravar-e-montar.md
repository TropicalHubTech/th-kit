# Gravar a tela e montar o vídeo

Caminho provado em Linux. Os scripts ficam em `scripts/` desta skill e recebem tudo por argumento: copie a pasta para o projeto do vídeo e não edite a da skill por causa de um app só.

## Ferramentas

| Para quê | O quê | Observação |
|---|---|---|
| Gravar a tela | Playwright (`playwright-core`) com `chrome-headless-shell` | O gravador é `scripts/record.mjs` |
| Montar e renderizar | HyperFrames, versão fixada na pasta do vídeo | Licença livre para empresa. O Remotion exige licença paga acima de 3 pessoas |
| Cortar, medir, conferir | `ffmpeg` e `ffprobe` | |

- **Nada sai da máquina:** exporte `DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1` antes de qualquer comando do HyperFrames, inclusive ajuda e análise de som. Não faça login no serviço dele nem instale as skills ou plugins dele, que pedem para enviar avisos de uso.
- **Projeto durável:** `videos/<nome>` ao lado dos repositórios, nunca em pasta temporária. Guarde lá `VIDEO.md`, cenas, composição, músicas e licenças.

## Passo a passo

```bash
export DO_NOT_TRACK=1 HYPERFRAMES_NO_TELEMETRY=1
(cd scripts && bun install)                                   # playwright-core
(cd film && bun install)                                      # hyperframes, versão fixa no package.json
node scripts/record.mjs --scenario scenes/<cena>.mjs --out captures/<cena>
node scripts/take-to-js.mjs --take captures/<cena> --film film
(cd film && ./node_modules/.bin/hyperframes audio audio/<faixa>.mp3 --only bpm,downbeats --json)
node scripts/fit-music.mjs --in film/audio/<faixa>.mp3 --out film/assets/music.wav --start <batida forte> --seconds <duração>
(cd film && ./node_modules/.bin/hyperframes check)
scripts/render.sh film <saida>.mp4 60 2
scripts/inspect.sh <saida>.mp4 review <instantes dos cortes, separados por vírgula>
```

Primeiro grave e monte **uma cena de 10 segundos do começo ao fim**. Quase todo problema aparece nela. Depois vêm as duas paradas para o veredito (`criar.md`, seção 9): o render em 1080p a 60 quadros é só o último, com tudo aprovado.

## Preparar o app

- Compilado como em produção, em uma cópia e um banco só do vídeo, com dado inventado que pareça uso de verdade.
- **Trocou ou recriou o banco, reinicie o servidor e prove que o antigo morreu:** porta livre antes de subir, e o registro do novo sem erro de porta em uso. Um servidor que sobrou responde às leituras normalmente, mas guarda a contagem de eventos do banco anterior e deixa de entregar parte das mudanças ao vivo: a tela mostra item sem grupo ou fora de ordem, e o clique gravado cai no item errado.
- **Olhe a folha de quadros da gravação, não só a do ensaio:** compare as duas cena a cena (agrupamento, ordem, item aberto) antes de montar. A gravação pode terminar sem erro e mostrar outra coisa.
- Entre por API, na função `signIn` da cena, antes de abrir a página. Selo de ambiente, login rápido e aviso de versão não podem aparecer: resolva pela configuração da cópia, nunca editando a tela.
- Cada tomada começa do mesmo estado: a cena zera os dados e os rascunhos dela antes de gravar.

## Gravar

- **Quadro a quadro, com o relógio da página controlado** (modo padrão do gravador). O screencast ao vivo e a tela virtual perderam a maioria dos quadros de um arrasto; o relógio controlado não perde nenhum e independe de quanto a máquina está ocupada.
- **A rede continua honesta:** como um segundo do vídeo leva vários segundos para gravar, uma resposta pareceria instantânea. O `network-gate.mjs` mede o tempo real de cada resposta e a entrega com esse mesmo atraso no relógio do vídeo. Confira a chegada da mudança contra navegadores normais.
- **A cena é declarada** (`scenario.example.mjs`): janelas, contas, gestos e esperas. Espere pelo que a tela mostra (`see`), nunca por um tempo chutado. Gestos na batida com `until(segundos)`.
- **O que é desenhado por cima só sai quando o da tela chegou.** Foto que voa até a linha, legenda que vira texto, janela que dá lugar a outra: o instante da troca é o que foi visto na gravação (`see`), nunca o do pedido mais um tempo fixo. A resposta varia de um item para outro, e a diferença vira um lugar vazio. Confira cada item, não só o primeiro.
- **Troca de tela sem página em branco e sem texto sobre texto.** Dissolver uma tela cheia de texto na outra mostra as duas ao mesmo tempo e parece defeito. A antiga some até o fundo liso do próprio app (uns 0,14 s) e só então a nova aparece (uns 0,22 s), sem mexer no que é igual nas duas, como a barra lateral. Quando algo se abre no meio da página, o que já estava lá desliza inteiro para o lugar novo e só o que é novo aparece. Confira em tamanho real o quadro do meio de cada troca: nenhuma palavra pode estar por cima de outra.
- **Etiqueta no mesmo lugar espera a anterior sair.** A nova começa quando a antiga termina; as duas juntas, mesmo por poucos quadros, misturam as letras.
- **Passo que a tela lista e o vídeo não mostra ganha uma legenda curta,** com a lista parada por mais de um segundo. Sem isso, quem assiste entende que o passo não existe.
- **Sequência de passos é uma tomada só.** Menu, configuração, botão, confirmação: a mesma janela com a câmera acompanhando, sem corte seco entre um passo e outro. Corte seco serve para mudar de assunto. Janela de outra página entra por cima, com a de baixo desfocada, e sai; o cursor é um só e vai de uma à outra. Deixe pelo menos um segundo entre um clique e o seguinte, porque quem assiste precisa achar o cursor, ler e entender; "rápido" no pedido é não ter passo sobrando, não gesto acelerado.
- **Mudou o motor do filme, não uma cena?** As assinaturas mudam todas. Rode com `ADOPT=1`: o script abre a página que gerou o que está guardado e a de agora no mesmo navegador, compara os mesmos instantes byte a byte, reaproveita só o que for igual e registra em `adopted.log`. Nunca ligue arquivo antigo a assinatura nova à mão. Página se compara com página, nunca com o vídeo pronto: o navegador do gerador quebra linha e pinta de outro jeito.
- **Duas pessoas:** duas janelas na mesma cena, cada uma com a sua conta, no mesmo relógio.
- **Gestos prontos:** além de mover, clicar, arrastar e digitar, o gravador solta arquivos vindos de fora (`dropFiles`), rola (`wheel`), usa atalho com tecla presa (`key("k", { with: ["Control"] })`) e faz o relógio da página correr para mostrar tempo passando (`hurry`, com `hasBendableClock` na janela). `app` com `tls` no cenário grava um app que se diz em https.
- **O gravador anota** onde o cursor estava em cada quadro, cada gesto e as caixas em que a câmera vai mirar. É isso que mantém o cursor desenhado em cima do efeito de passar o mouse.
- **Grave acima do maior zoom** (`--scale`), nunca em 2x por hábito: a regra está em "Nitidez no zoom".

## Montar

- `scripts/stage.js` dá a câmera, o cursor e a posição de cada janela como funções puras do tempo: um quadro é sempre igual, peça quem pedir.
- Fontes do app em arquivo local, com os pesos usados. Biblioteca nunca por CDN.
- Só `transform` e `opacity` na animação. Nenhum `setTimeout`, `Date.now`, `requestAnimationFrame` nem sorteio sem semente; procure por eles antes do render final.
- Tela dividida: mostre uma coluna ou um painel de cada janela, não a tela inteira, senão nada se lê no celular.

## Música

- Baixe pelo site de origem e leia a licença lá. A gratuita da Mixkit cobre web, redes e anúncios de empresa; não cobre TV, rádio, jogo nem CD. A Pixabay permite uso comercial, mas recusa download automático: quem baixa é uma pessoa. Não contorne bloqueio.
- Guarde o texto da licença, o endereço e o dia da leitura em `film/licenses`.
- O pico sobe na compressão do arquivo final: deixe a trilha em -2 dBTP para o vídeo sair em -1.

## Pegadinhas

| Sintoma | Causa e saída |
|---|---|
| Vídeo borrado no zoom | Gravação: `deviceScaleFactor` sozinho grava em 1x, precisa também de `--force-device-scale-factor`. Montagem: a janela está sendo desenhada pequena e esticada ("Nitidez no zoom") |
| A cena anterior reaparece em um corte | O HyperFrames controla a `visibility` do vídeo: esconda por `opacity` em um elemento em volta |
| Processo que não termina depois do `check` | Ele deixa um navegador aquecido: encerre pelo PID |
| Texto de uma tomada anterior no campo | O app guardou o rascunho: zere antes de cada tomada |
| Argumento negativo ignorado | Use `=`: `--lufs=-15` |
| `check` verde e quadro errado | Ele não vê tudo. Abra as folhas |

## Nitidez no zoom

Todo quadro tem de aguentar ser visto em 100%, e o zoom é onde a falha aparece: letra macia, borda em degrau. A nitidez se perde em três lugares, e resolver um não resolve os outros. Conferir só o tamanho do arquivo gravado engana.

1. **Gravação:** pontos por pixel ≥ maior zoom da câmera × (altura do filme ÷ 1080). Zoom de 2,5 num filme em 1080p pede gravação em 3x. Imagem posta dentro da tela (PDF, foto, avatar) segue a mesma conta.
2. **Montagem:** sob `perspective`, o navegador desenha a camada no tamanho dela e estica o resultado, então uma gravação em 4x sai tão macia quanto a de 1x, e gerar o filme em 4K não conserta. Monte a janela já no tamanho do maior zoom (CSS `zoom: Z` no elemento que a câmera move) e devolva na transformação: `new DOMMatrix().scale(1 / Z, 1 / Z, 1 / Z).multiply(camera)`. A câmera e a geometria não mudam. Não use `will-change: transform` nesse elemento.
3. **Codificação:** x264 no processador, `--crf 10` ou menor no original. Entregue um arquivo só, o normal. Versão leve só quando a pessoa pedir ou quando o destino recusar o tamanho, e ela sai do original, nunca de uma já comprimida.

- **Como provar:** para cada zoom do roteiro, tire um quadro do filme gerado, corte um pedaço com texto e borda inclinada, amplie 3x com `flags=neighbor` e olhe ao lado do mesmo quadro sem a correção. Faça isso na primeira cena de 10 segundos, antes de gravar o resto, e de novo no arquivo final e na versão leve.
- **Texto, ícone e logo** desenhados na montagem são vetor ou texto de verdade, nunca imagem.
- **Memória:** em 3x ou 4x o x264 com as opções normais guarda dezenas de quadros e passa de 3 GB por janela. Limite com `-threads 3 -rc-lookahead 8`. Duas janelas ao mesmo tempo dobram a conta.
- **Disco:** o gerador extrai todos os quadros da cena em PNG (cerca de 1 GB a cada 15 s de janela em 3x). Aponte `--frames-cache-dir` para um disco com folga, e apague o que um teste interrompido deixou: ele não é reaproveitado.

## Placa de vídeo e processador: os dois, cada um no que faz melhor

- **Gravação, geração e junção mostram a porcentagem no painel** (`th-progresso-visivel`): total em quadros (duração vezes quadros por segundo), contagem pelos quadros já desenhados ou pelo `-progress` do ffmpeg. Filme gerado em trechos conta o filme inteiro, não cada trecho.
- **Ajuste refaz só a cena que mudou.** Nunca gere o filme inteiro por causa de um pedido. `scripts/render-changed.sh` monta a página, divide o filme nos cortes secos, dá a cada trecho uma assinatura feita do que o gerador vai ler (`scripts/stretches.mjs`: a página montada, cada arquivo dela, as gravações, os tempos contados do próprio começo, a qualidade e a versão do gerador) e só gera a que ainda não existe. Cena que apenas mudou de lugar é a mesma, e voltar atrás numa mudança não custa nada. `LIST=1` diz o que seria gerado: rode antes e diga à pessoa quantos segundos do filme vão ser refeitos.
  - O script só prepara as gravações da cena que vai desenhar (`scripts/only-stretch.mjs`), porque o gerador extrai os quadros de todo vídeo da página antes do primeiro quadro, e já mostra a barra por quadros.
  - Monte o corte já para isso: cada cena começa e termina em corte seco, `cut.js` diz em `code` que arquivo é lido só por algumas cenas, e nada desenhado depende da posição da cena na lista. O que ninguém declarou vale para todas: na dúvida o script refaz, porque refazer custa minutos e cena velha vai ao ar. Depois de mexer em `code`, mude um arquivo de cada tipo (foto, texto, ícone, código) numa cópia e confira que a assinatura das cenas dele muda.
  - O depósito dos trechos fica fora do `/tmp` e sobrevive à entrega: apagá-lo faz o próximo ajuste custar o filme inteiro. Limpe os quadros extraídos (`frames`), não os trechos.
  - Música contínua entra só na união. Cena nova tem a duração de um número inteiro de compassos, para o que vem depois continuar no tempo.
  - Gravação que a montagem trata (parada, trecho pulado, troca de tela) também fica guardada pelo que a compõe. Tratar de novo a cada montagem custa minutos e não muda nada.
- **Comprima uma vez só.** Cada trecho é guardado já na qualidade do arquivo final, e unir é copiar. No x264, `-preset faster -crf 16` gastou perto de um terço do processador do `slow` com a mesma qualidade medida (SSIM); meça em três segundos do filme antes de escolher outro. Etapa que só junta ou comprime não pode levar mais que a geração.

Não é uma fila de um depois do outro. As etapas correm juntas, e cada uma tem o seu lugar certo:

| Etapa | Onde | Como |
|---|---|---|
| Desenhar os quadros (página, zoom, WebGL) | Placa, se houver | O HyperFrames detecta sozinho (`--browser-gpu` automático). Não desligue |
| Codificar os rascunhos | Placa, se ela souber codificar | `--gpu` |
| Codificar o arquivo final | **Processador** | Sem `--gpu`: o x264 dá mais nitidez no mesmo tamanho, e texto de tela é onde a perda aparece |
| Gravar a tela quadro a quadro | Processador | O gravador desta skill, com relógio controlado, não usa a placa |
| Vários quadros ao mesmo tempo | Processador e memória | `--workers 2`. Mais que isso só num trecho de teste, nunca direto no arquivo final: cada um ocupa memória da placa, e quando ela acaba o vídeo sai pronto, sem erro, com imagem faltando |

- **Ter placa não garante codificar.** Modelos de entrada desenham, mas não têm codificador, e aí `--gpu` não serve. Teste antes: `ffmpeg -v error -f lavfi -i testsrc2=s=1920x1080:d=1 -c:v h264_nvenc -f null -` (NVIDIA). Falhou: codifique no processador, sem insistir.
- **Vídeo pronto não é vídeo certo.** Placa sem memória apaga desenho feito em canvas e embaralha pedaços de um quadro só, que passam em folha de quadros espaçada. Todo arquivo final passa por duas conferências, com `uv run --with numpy python`: `scripts/lone-frames.py <final>` (um a seis quadros em que parte da imagem salta e volta ao que era; mostra o primeiro quadro e quantos são) e `scripts/same-as-draft.py <final> <rascunho>` (o que o rascunho mostra e o final perdeu). Passe a primeira também no rascunho: uma folha de um quadro por segundo quase nunca pega esse defeito. Achou algo: gere de novo, com um worker, a cena inteira entre dois cortes secos (`--start` e `--end`, no mesmo modo do resto) e emende nesses cortes; nunca remende o quadro.
- **Placa fraca ou com pouca memória** pode empatar com o processador, e ela também desenha a área de trabalho de quem está usando a máquina. Com menos de 1 GB livre nela (`nvidia-smi`), use 1 worker, e não grave nem gere outra coisa ao mesmo tempo. A cena com janelas grandes empilhadas e desfocadas é a primeira a sair quebrada.
- **Meça, não suponha:** renderize o mesmo trecho curto com `--browser-gpu` e com `--no-browser-gpu`, duas vezes cada, e compare o tempo de `capture` no resumo do comando.
- **Do primeiro ao último quadro, o mesmo modo.** Não junte trechos renderizados de um jeito com trechos do outro: a suavização das bordas pode mudar.

## Custo

Por passada, numa máquina de 12 núcleos: gravar leva cerca de 10 vezes a duração da cena, e renderizar cerca de 8 vezes a do vídeo, com uns 1,5 GB. Grave cenas separadas, para refazer só a que mudou. Apague quadros brutos e tomadas velhas ao terminar.
