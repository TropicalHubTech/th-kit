---
name: th-testes-ci
description: >-
  Regras da Tropical Hub para testes, verificação e CI: só teste que protege regra, TDD quando a mudança cria regra, auditoria e poda da suíte, nunca teste de ausência, de texto ou de layout, nunca instável, verificar com evidência antes de declarar pronto, CI com shards medidos pelo custo real, custo de Actions, runners mais baratos (Blacksmith), mock de E2E sem estado global e ajustes que runner rápido expõe. Use ao escrever, alterar ou podar teste, antes de commit ou PR, ao validar uma mudança, ao otimizar tempo ou custo de CI, ou ao mexer em workflow de CI, runner, Playwright ou Vitest.
---

## Testes: só os que protegem uma regra

Um teste só vale se **falha numa regressão realista de algo em que usuários ou chamadores confiam**. Cobertura e quantidade não contam.

- **Teste só quando a mudança cria ou altera uma regra** em que alguém vai confiar daqui para frente. Senão, diga em uma linha "sem teste" e implemente.
- **Nunca teste ausência** (botão, rota, opção, menu removido), nem texto, cópia, estilo, layout, navegação ou configuração sem promessa de compatibilidade. Exceção: ausência prometida (endpoint recusa sem login, ação destrutiva começa desligada), testada pelo resultado.
- **Nunca teste de desempenho como portão:** nada de teste que falha por latência, tempo de resposta, milissegundos, uso de CPU ou de memória, nem por "terminou em menos de X". O resultado depende de quem mais está usando a máquina (outra sessão, outro agente, o CI ao lado) e fica vermelho sem o código ter mudado, travando o push de todo mundo. Desempenho se trabalha no próprio app: mede-se durante o trabalho, no navegador ou com o perfilador, e o número vai no relato da entrega, nunca numa asserção. Teste de tempo real confere que a mudança chega à outra tela, com espera generosa, sem limite de tempo. Achou um teste assim, corte a asserção de tempo e mantenha o que ele prova de comportamento.
- **Remoção de feature:** apague os testes que a cobriam, ache quem ainda a chamava e rode o que sobrou. Não crie teste novo.
- **Mudança só visual ou de copy:** nenhum teste novo; só ajuste os existentes que quebrarem por causa dela e que leem esse texto ou `data-testid`.
- **Bug real:** um teste de regressão, no nível mais estreito que seja dono do comportamento (unitário antes de E2E), que falhava antes da correção.
- **E2E só para fluxo crítico de ponta a ponta** (dinheiro, pedido, integração), nunca para provar uma mudança de tela. Antes de criar E2E, pergunte-se se um teste menor protege o mesmo.
- **Não altere a expectativa de um teste existente só porque a saída nova é diferente.** Só quando a regra mudou ou o teste estava errado, dizendo por quê. Teste que fica sem sentido depois da mudança é apagado, não "ajustado até passar".
- Ao revisar PR (refutação, risco): teste de ausência, de texto estático ou que repete a implementação é **should-fix** (cortar).

**Projeto novo (monorepo Bun, `th-bun-monorepo`):** teste unitário e de API com `bun test` (`bun:test`), instalação em CI com `bun ci`, partição com `--shard`; Playwright continua o único runner de E2E de navegador. As receitas com `npm ci` e Vitest em `references/ci.md` valem para projeto legado e não são migradas sozinhas.

## Referências desta skill (leia antes de agir no assunto)

| Assunto | Referência |
|---|---|
| Decidir e escrever teste primeiro (red → green → refactor) e evidência de cada contrato | `references/tdd.md` (a evidência está no fim do mesmo arquivo) |
| Julgar se a suíte pega regressão real; manter, corrigir ou cortar | `references/qualidade-de-teste.md` |
| Poda em lote de testes que não guardam comportamento | `references/podar-testes.md` |
| Verificar a mudança antes de declarar pronta (comandos, QA, relatório) | `references/verificacao.md` |
| CI: shards por custo, Blacksmith e runners, custo de Actions, mock de E2E, E2E sem flake | `references/ci.md` |

**Poda por conta própria:** ao remover uma feature (varrer os testes que sobraram) e quando o usuário pedir para limpar ou enxugar a suíte. Liste antes de apagar e rode a suíte entre os lotes; nunca mate um teste vermelho de contrato válido para esconder falha.

## Verificação: evidência, não afirmação

Antes de declarar qualquer tarefa pronta, siga `references/verificacao.md`. Em resumo: descubra os comandos no repositório (lockfile, `scripts`, CI); rode formatação, lint, typecheck, testes e build aplicáveis; execute a aplicação como um QA faria quando houver como; reporte comandos e resultados, inclusive o que não rodou e por quê. Após três tentativas falhas na mesma verificação, pare e peça ajuda. Não altere testes, lint ou tipos para a mudança passar (única exceção: comportamento que o usuário mandou remover).

## Nunca teste instável

Teste que passa e falha sem mudar o código é pior que nenhum. Nada de `waitForTimeout`/sleep como sincronização (janela fixa só para provar ausência, curta e comentada); espere sinal real; antes de clicar, espere o elemento estável; nada de relógio real, ordem entre testes, estado global, porta fixa ou dado deixado por outro; cada teste monta e limpa o seu. Rode com CPU ocupada (`taskset -c 0`) e repetido (`--repeat-each=5`) antes de entregar. Teste que falhou sem causa no código é investigado; sem causa achada, é removido e o motivo documentado.
