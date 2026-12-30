---
name: th-session-hygiene
description: >-
  Higiene de sessão da Tropical Hub: níveis de memória e o que cada um libera ou proíbe, prova de que uma tarefa em segundo plano realmente começou, faxina de fim de vez (agentes, processos, monitores, abas) e lista de tarefas. Use ao rodar build, teste, E2E, vários subagentes ou script longo, quando o aviso de RAM aparecer, ao subir servidor ou monitor, antes do resumo final de uma entrega e ao manter a lista de tarefas.
---

# Higiene de sessão

## Memória: paralelismo por padrão

Testes com o número padrão de workers (Vitest, Jest, Playwright 4 a 6), builds e lint em paralelo, vários subagentes quando o trabalho é independente. Não force `--workers=1`, `--runInBand` nem `NODE_OPTIONS` baixo por segurança: 1 worker só com estado compartilhado (banco, porta, arquivo) ou quando o repositório manda.

Meça a memória disponível (`MemAvailable` em `/proc/meminfo`, ou `free -m`; no macOS, livre mais inativa via `vm_stat`). No Claude o hook `ram-watch` mede e avisa; nos outros agentes meça uma vez antes de suíte E2E ou de vários builds.

| Disponível | Nível | O que fazer |
|---|---|---|
| acima de 6 GB | normal | paralelismo por padrão |
| abaixo de 6 GB | aviso | não abra trabalho pesado novo; termine o que está rodando |
| abaixo de 2,5 GB | crítico | testes com 1 worker, nenhum subagente novo, nenhum build paralelo, nenhum E2E nem navegador; leitura, edição e `git` continuam |
| abaixo de 1 GB | emergência | pare o pesado agora (build, teste, E2E, subagente, servidor que você subiu) e avise o usuário |

Quando o aviso aparecer, obedeça na hora e diga em uma linha o nível e o que reduziu. Voltou acima de 6 GB, volte ao paralelismo. Memória sumindo: ache o processo (`ps -eo rss,comm --sort=-rss | head`) e pare o que for seu.

## Tarefa em segundo plano: prove que começou

Em cerca de 20 s: o processo existe, o log cresce, a primeira linha esperada apareceu. Sem isso, não diga "rodando". Encadeamento com `&&` ou `nohup`: confira os pré-requisitos e rode uns 10 s em primeiro plano antes. Monitor tem sinal de falha e de travamento; silêncio não é sucesso. O relato traz só o que você verificou agora. Script de lote: linha de partida e código de saída por etapa; a primeira falha aborta. O que a pessoa vê enquanto espera (barra, porcentagem, etapa): `th-progresso-visivel`.

## Faxina de fim de vez

Antes do resumo da entrega, nada fica rodando à toa.

1. **Agentes:** liste os subagentes (`ListAgents` ou as notificações) e pare quem já entregou ou está esperando shell ou trabalho de fundo próprio (`TaskStop`). Resultado útil recebido: pare, mesmo com processo filho. Só no Claude Code: se as duas ferramentas estiverem diferidas, carregue-as com `ToolSearch`; nos outros agentes, use o que a sessão tiver.
2. **Processos que você subiu:** `ss -ltnp` nas portas usadas, `ps -eo pid,etime,args` e `jobs`; encerre pelo PID. Servidor de dev que o usuário está testando fica; preview, headless e watcher que você subiu saem.
3. **Monitores e abas** que você abriu: pare os que cumpriram o papel e feche as abas.
4. Confira de novo e diga em uma linha o que parou e o que ficou de propósito.
5. Todo briefing de subagente manda encerrar o que ele subiu antes de devolver.

O usuário disse que travou: pare na hora e explique em uma linha. Trabalho real ainda em andamento: não pare, e diga qual.

## Lista de tarefas

A lista visível acompanha o trabalho real. Ao terminar um passo, atualize junto da próxima ferramenta. Plano mudou: reescreva a lista. Antes de PR, merge ou mensagem, confira; no fim, tudo concluído.
