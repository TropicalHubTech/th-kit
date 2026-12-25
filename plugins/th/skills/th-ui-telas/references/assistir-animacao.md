# Assistir animação quadro a quadro

Animação não se aprova por uma captura nem pela leitura do código. Grave os quadros, abra todas as folhas e olhe cada quadro.

## Rodar

A página precisa estar no ar (servidor de desenvolvimento ou publicado). O script usa Bun e o Chrome instalado, sem dependências, e encerra o próprio Chrome ao terminar.

O script fica em `scripts/frames.ts`, ao lado do `SKILL.md` desta skill. Rode a partir dessa pasta. Exemplos:

```bash
# a partir da pasta da skill
bun scripts/frames.ts <url> \
  --selector=<css> [--selector=<css>] [--name-from=<css>] \
  [--step=100] [--width=1440] [--height=900] [--duration=<ms>] \
  [--reduced-motion] [--mode=auto|seek|virtual] --out=<pasta>
```

- Cada elemento que casa com um seletor é gravado separado, só a sua caixa. Sem seletor, grava a janela inteira.
- `--name-from` nomeia a pasta de cada objeto pelo texto que o identifica ao lado dele (legenda, título do card).
- Use uma pasta de saída por rodada (normal, sem movimento, largura estreita), no scratchpad: o `report.json` é sobrescrito.
- Modo `seek`: as animações CSS, WAAPI e SVG são paradas e posicionadas em cada instante, e o resultado se repete. Modo `virtual`: o movimento vem de timer ou `requestAnimationFrame` e o relógio do Chrome é controlado. O `auto` escolhe e o relatório diz qual foi.
- Force `--mode=virtual` quando a animação de entrada toca uma vez só ou quando timers disparam com intervalo longo. No modo virtual sem repetição detectada são gravados 10 s; ajuste com `--duration` para um ciclo exato.

Saída: `<pasta>/<objeto>/frame-NNN.png`, `sheet-NN.png` (número e tempo em cada célula, cabeçalho vermelho nos quadros apontados) e `<pasta>/report.json`. Com `--reduced-motion` sai também `overview-NN.png`, com o estado parado de todos.

## Rodadas obrigatórias

1. Ciclo completo na largura de desktop.
2. `--reduced-motion`, para o estado parado.
3. Largura estreita (`--width=360`) por amostragem, com passo maior.
4. Se o mesmo objeto aparece em outro tamanho ou outra página, ao menos um passe lá.

## Olhar

Abra **cada** folha com a ferramenta de leitura de imagem, na ordem, e percorra cada quadro. Os apontamentos não substituem isso. Para cada objeto, responda:

- O movimento encena a função do objeto, na ordem certa, sem precisar de legenda?
- Algo se teletransporta, pisca, se sobrepõe a outro, é cortado, fica morto sem motivo ou reinicia de repente?
- Peças que se ligam (linha e ponto, trilha e item, ponteiro e marca) andam juntas em todos os quadros?
- O fim do ciclo volta ao começo sem corte?
- O estado parado está completo: tudo o que a animação constrói aparece, nada ficou a meio caminho?
- Alguma peça passa da moldura em que deveria ficar (porta além do batente, item além do contêiner)? Prove em vez de olhar: pause a animação, percorra o tempo em passos de 16 ms e compare a caixa da peça com a da moldura em cada passo.
- Entre dois quadros vizinhos, a peça anda muito mais que nos outros (salto), ou para seca ainda em velocidade? O fim desacelera e assenta?
- A duração está na faixa de `movimento-e-transicoes.md` para o tamanho do movimento? Gesto frequente acima de 300 ms ou curso grande abaixo de 200 ms é defeito.

Defeito fraco não aparece na folha reduzida: compare o brilho do mesmo item entre quadros vizinhos (duas camadas trocando em meia transparência dão uma piscada) e o tom e a espessura ao longo de uma linha feita de pedaços, sobretudo na largura estreita. Em dúvida, amplie o `frame-NNN.png` original ou rode de novo com `--step=20` e `--duration`.

## Ler os apontamentos

São pistas, não veredito. Confirme cada um nos quadros antes de relatar.

| Apontamento | Significa | Cuidado |
|---|---|---|
| `jump` | um passo muda muito mais que os vizinhos | surgimento instantâneo proposital também aparece |
| `seam` | corte entre o último e o primeiro quadro | |
| `frozen` | quadros iguais por 2 s ou mais | pausa de leitura no estado final é normal |
| `no-motion` | nada muda | confira o modo usado e o `--duration` |
| `edge` | algo muda na borda da caixa | pode ser sombra ou brilho |
| `outside-box` | elemento em movimento passa da caixa | |
| `loop-mismatch` | um ciclo depois a imagem não repete | o comprimento calculado está errado; informe `--duration` |
| `moves-under-reduced-motion` | ainda há movimento com movimento reduzido | SVG com SMIL não obedece a preferência sozinho |
| `console-error` | erro no console da página | |

Salto e emenda só são julgados com passo de até 250 ms. Sobreposição, ordem errada, movimento pequeno demais e sentido da encenação não são detectados: só o olho pega.

## Relatar

Para cada objeto: os caminhos das folhas, os apontamentos confirmados e descartados (com o motivo) e o que foi visto, citando número de quadro e tempo. Separe defeito visível de opinião de design. Defeito no escopo da entrega é corrigido e gravado de novo antes de entregar.
