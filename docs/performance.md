# Desempenho

Todo número abaixo sai de `bun run bench` (medição) e `bun run size` (tamanho). Os valores brutos ficam em `docs/bench-latest.json`. O orçamento de tamanho quebra o CI quando estoura; o benchmark é manual e comparado a cada mudança em caminho quente (ver `docs/improvement-loop.md`).

Máquina: AMD Ryzen 5 4500 (12 threads), 32 GB, Bun 1.4.5, Linux. Mediana de 3 execuções.

## Tamanho (gzip, minificado, com tree-shaking)

| Pacote                            | Tamanho | Orçamento | Observação                              |
| --------------------------------- | ------- | --------- | --------------------------------------- |
| `kit-realtime/protocol` (cliente) | 1296 B  | 1450 B    | sem código de servidor (checado)        |
| `kit-realtime-client`             | 2075 B  | 2350 B    | sem código de servidor (checado)        |
| `kit-react`                       | 496 B   | 700 B     | com `react` externo                     |
| `kit-tools`                       | 1385 B  | 1550 B    |                                         |
| `kit-ai`                          | 8353 B  | 9400 B    | provedor, livro de custo, laço, defesas |
| `kit-mcp`                         | 3304 B  | 3700 B    |                                         |
| `kit-realtime` (servidor)         | 4564 B  | 5100 B    | hub, canais, outbox                     |

Método: `scripts/measure-size.ts` empacota o `dist/` de cada pacote com `Bun.build` (minify, alvo `browser` ou `bun`) e comprime com gzip. Os pacotes de navegador também falham se o bundle contiver identificadores só de servidor.

## Hub de tempo real: entrega para N sockets

Cenário: 2000 sockets WebSocket de verdade, abertos por 4 processos geradores de carga, assinando o mesmo canal; o servidor recebe o evento no outbox e entrega a todos. Comparamos duas formas de entregar, as duas no mesmo servidor `Bun.serve`:

- **naive**: laço sobre os sockets, `JSON.stringify` e `send` por socket (a forma comum).
- **hub**: o quadro é serializado uma vez e publicado com `server.publish` (pub/sub nativo do Bun), com anel de retomada por canal.

| Modo  | Sockets | Eventos      | Entregas/s | Custo de servidor por evento | p50     | p99     | Memória por socket |
| ----- | ------- | ------------ | ---------- | ---------------------------- | ------- | ------- | ------------------ |
| naive | 2000    | 500 (rajada) | 101.870    | 19.602 µs                    | 9,6 ms  | 22,1 ms | 4,4 KB             |
| hub   | 2000    | 500 (rajada) | 1.366.715  | 35,6 µs                      | 15,0 ms | 31,4 ms | 7,3 KB             |
| naive | 2000    | 200 a 50/s   | 50.501     | 19.485 µs                    | 9,7 ms  | 24,8 ms | 4,4 KB             |
| hub   | 2000    | 200 a 50/s   | 54.641     | 139,6 µs                     | 8,8 ms  | 21,9 ms | 7,5 KB             |

Leitura honesta:

- **Vazão e custo de servidor:** o hub entrega 13,4 vezes mais por segundo em rajada e gasta cerca de 550 vezes menos CPU de servidor por evento (35,6 µs contra 19,6 ms). Em ritmo de 50 eventos por segundo as duas formas alcançam a mesma vazão (o limitante é a taxa do gerador), mas o servidor naive gasta cerca de 140 vezes mais CPU para isso, e esse é o custo que cresce com o número de sockets.
- **Latência p50 e p99:** ficam em milissegundos de um dígito a dezenas, limitadas pelos 4 geradores de carga na mesma máquina (eles competem pelas mesmas threads). Em rajada o hub tem p99 maior porque entrega 13 vezes mais mensagens no mesmo intervalo; o número de latência não mede o servidor, e sim a fila de leitura dos geradores. Não usamos a latência para vender o hub; vendemos CPU de servidor e vazão.
- **Memória por socket:** o hub custa mais (cerca de 7,3 KB contra 4,4 KB) porque cada socket mantém assinatura nativa de canal e do tópico de batimento. É o preço da entrega em uma publicação, e está documentado, não escondido. Com 100 mil sockets seriam cerca de 730 MB contra 440 MB.
- Linhas de 20 sockets existem para mostrar que o hub não piora o caso pequeno (p99 de 1,3 ms contra 2,0 ms); a memória por socket nessas linhas é dominada por custo fixo do processo e não é comparável.

Método: `scripts/bench.ts` sobe `scripts/bench/hub-server.ts` no modo `naive` ou `hub`, abre os sockets com `scripts/bench/hub-load.ts` em 4 processos, dispara os eventos pelo endpoint `/burst` e coleta `/stats`. Cada cenário roda 3 vezes e vale a mediana. A latência é medida no gerador: horário de recebimento menos o `sentAt` que o servidor carimbou no quadro (mesma máquina, mesmo relógio).

## IA: sobrecarga do laço de ferramentas

Provedor falso e livro de custo em memória de tempo constante; mede só o que o kit adiciona.

| Operação                                                                | Custo                                                 |
| ----------------------------------------------------------------------- | ----------------------------------------------------- |
| Validar entrada de ferramenta (`isValid`, sem alocação)                 | 0,09 µs                                               |
| Validar explicando o erro (`checkSchema`)                               | 0,36 µs                                               |
| Estimar custo (aritmética inteira)                                      | 0,004 µs (a versão direta, com texto, custava 1,6 µs) |
| Sobrecarga do laço numa resposta simples                                | 0,61 µs                                               |
| Sobrecarga por passo de ferramenta                                      | 1,09 µs                                               |
| `runTool` completo (acesso, entrada, execução, saída)                   | 0,41 µs                                               |
| Resposta completa (`answer`: defesas, reserva, laço, acerto, validação) | 7,8 µs                                                |

Para comparação, uma chamada de modelo leva centenas de milissegundos: a sobrecarga do kit é menos de 0,001% dela. O orçamento existe para que o kit nunca vire o gargalo e para pegar regressão.

Método: `scripts/bench/ai.ts` aquece o JIT, repete cada operação muitas vezes com `performance.now()` e reporta a média por chamada.

## Como reproduzir

```
bun install
bunx tsc -b && bun run size
bun run bench
```

Os números de tamanho são determinísticos; os de benchmark variam alguns por cento entre execuções e por isso valem a mediana de 3.
