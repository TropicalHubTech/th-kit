# Loop de melhoria

Quem consome o kit e acha bug, lacuna de tipo, gargalo ou melhoria **não contorna no projeto**: corrige aqui (skill `th-capacidades-base`).

## Sob demanda

1. Reproduza com um teste que falha neste repositório.
2. Corrija numa worktree, com `bun run verify` verde (tipos, lint, formato, genericidade, docs de agente, testes com Postgres, tamanho).
3. Mexeu em caminho quente (hub, laço, ledger, cliente)? Rode `bun run bench` e cole antes e depois na descrição.
4. Um PR por rodada, com entrada de versão (`bunx changeset`). Merge sem squash.
5. O projeto consumidor aponta para a versão corrigida (`bun link` durante o trabalho, versão publicada depois) e roda a suíte dele contra ela.
6. Quebra de contrato público exige nota de migração e ajuste de todos os consumidores conhecidos no mesmo ciclo.

## Rotina semanal (descrita, ainda não automatizada)

Nenhuma automação agendada que abre PR foi criada. Quando for ligada, a rotina é um agente em nuvem (`schedule`) semanal que roda este roteiro numa worktree limpa e abre **um** PR agrupado se achar algo:

| Passo                  | Comando ou critério                                       | Ação se falhar                                                                                             |
| ---------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Gates                  | `bun install --frozen-lockfile && bun run verify`         | corrigir a causa; teste instável é investigado, nunca repetido nem pulado                                  |
| Tamanho                | `bun run size`                                            | orçamento estourou: achar a causa; subir orçamento só com justificativa no PR                              |
| Desempenho             | `bun run bench`; comparar com `docs/bench-latest.json`    | piora de mais de 20% em p99, eventos por segundo, memória por socket ou custo do passo do laço: investigar |
| Dependências           | `bun outdated`                                            | atualizar patch e minor com gates verdes; major vira nota                                                  |
| Tipos frouxos          | buscar `any` e `as` novos em `packages/*/src`             | trocar por tipo real ou justificar em comentário curto                                                     |
| Documentação de agente | `bun run docs:check`                                      | `bun run docs:agents`                                                                                      |
| Consumidores           | rodar a suíte dos projetos que usam o kit contra o `main` | quebra: abrir o PR com a nota de migração                                                                  |

Regras da rotina: nunca muda contrato público sem nota de migração, nunca publica versão sozinha, nunca faz merge, nunca roda sem os gates verdes.
