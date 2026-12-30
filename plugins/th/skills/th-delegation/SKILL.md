---
name: th-delegation
description: >-
  Como delegar a subagentes na Tropical Hub: quando delegar, qual agente usa (executor, scout, designer, refuter, revisor-risco, qa-explorador), modelo e esforço, briefing, briefing e revisão do designer, revisão com achados por gravidade, QA de portal ou fluxo grande e a matriz caso, capturado, veredito. Use ao abrir ou briefar subagente, ao receber o resumo de um, ao pedir revisão ou QA.
---

# Delegar a subagentes

## Quando e quem

- **Delegue quando compensa.** Cada subagente refaz o contexto e devolve um relatório que a sessão relê. Delegue trabalho grande e independente que ganha em rodar em paralelo (módulos sem relação, investigação ampla em muitos arquivos); o que a sessão termina em poucas chamadas, ela mesma faz. Se um subagente basta, abra um só. Independentes saem juntos, em segundo plano, cada um com seus arquivos; diga na hora o que foi delegado. A sessão integra (diff, gates, commit) e não refaz o que o subagente já entregou.
- Não abra agente para o que depende do resultado de outro. `Workflow` só com pedido explícito. A memória disponível limita quantos (`th-session-hygiene`).
- `executor`: código que não é design. `scout`: leitura, logs, varredura, conferir fato; devolve um resumo só com o que responde ao briefing. `designer`: só visual. `refuter`: revisão de rotina. `revisor-risco`: segurança, concorrência, migração, máquina de estados, API pública, dinheiro. `qa-explorador`: portal ou fluxo grande.
- **Saída bruta não entra na sessão principal:** varrer repositório, ler arquivo grande, log, transcrição ou busca longa vai para o `scout`. O `executor` não é batedor. Leitura pontual que cabe numa chamada fica na sessão, com recorte (`offset`/`limit`, `head`, contagem, `jq`).
- **Modelo e esforço:** Opus só no design; `scout` em Haiku, com esforço `low`; o resto em Sonnet; Opus e Sonnet em `high`. Nunca passe `model: "opus"` ao `general-purpose` nem ao `refuter`: o `general-purpose` fica em Sonnet e raciocínio fixado é o `executor`. Revisão mais exigente pede briefing mais cuidadoso, não mais modelo. Fork segue o modelo da sessão: não use fork para pesquisa. O nome do modelo no agente é sugestão: sem o slug, use a família equivalente.

## Briefing

Um subagente por entrega, abaixo de 100K tokens, dizendo o que já está pronto. Escreva pela cabeça de quem recebe: o que ele não tem como saber, o que precisa para agir e o que deduziria errado. Repasse documentos (se houver), a lista de tarefas e a regra de nomes em inglês (identificador, campo, arquivo, teste em inglês; português só no texto de tela). Deliberação que não muda a tarefa fica de fora. Mande corrigir o que achar no escopo e encerrar o que subiu.

## Designer

Único em Opus, só visual, e não vê a conversa. O briefing traz: worktree e branch; arquivos só de UI, CSS, teste e copy; o objetivo nas palavras do usuário; o comportamento; as informações que a tela mostra ou coleta, em palavras; as restrições (`data-testid`, textos de teste, acessibilidade, o que reaproveitar); o que a lógica entrega em cada estado (espera, erros, quantidade, tamanho real dos dados).

**Quem decide a estrutura é ele:** não dite componentes, props nem fluxo quando isso for design. Dado da API é fato; a ligação com os dados se adapta ao que ele definiu. Ajustes voltam a ele por `SendMessage`.

Ao receber o resumo, confira a tabela `caso | capturado | veredito`. Faltou loading, erro, lista cheia, nome enorme ou item recém-adicionado? Devolva. Abra você 2 ou 3 capturas dos casos mais arriscados antes de integrar. Exija desktop e celular, `prefers-reduced-motion`, formatação, typecheck, specs relacionados e nenhum commit. Veredito diferente de ok volta ao designer, não ao usuário.

## Revisão

Depois do `executor`, mudança de rotina passa pelo `refuter`, que abre quem chama o código alterado; mudança de risco passa pelo `revisor-risco`. Na resposta ao usuário, liste cada achado (blocker, must-fix, should-fix, nice), o que era e como foi corrigido ou por que ficou de fora; não resuma em "zero must-fix". Não crie `docs/refutador.md`: o resultado vai no PR. A rodada seguinte revisa só o diff das correções.

Julgamento de performance e beleza antes de terminar funcionalidade ou correção: `th-julgamento`. Em mudança pequena, ele entra no mesmo passe do `refuter`.

## QA

Portal ou fluxo grande, antes de avisar o cliente: `qa-explorador`, que só testa, com contas de cada perfil, a spec e o histórico de retornos. Corrija os apontamentos e rode de novo.

## Imperfeição achada

Todo briefing manda corrigir o que for defeito do escopo. O resumo vem com a matriz `caso | capturado | veredito`; veredito diferente de ok volta ao subagente.
