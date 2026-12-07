# AGENTS.md (th-kit)

Kit da Tropical Hub em Bun puro: bases declarativas (fila, tempo real, IA com ferramentas e MCP, e-mail) com SDK de cliente para web e celular. Regra mestra na skill `th-capacidades-base` (stack em `th-bun-monorepo`).

- Experiência pensada para agente: funções `define*` tipadas, erros que dizem o conserto, exemplos executáveis, documentação para IA gerada do código, suíte de conformidade. Sem gerador por imitação.
- Núcleo sem framework e sem dependência; adaptadores finos por plataforma; fake obrigatória por provedor; desempenho com número (tamanho do pacote, latência) em todo caminho quente.
- Loop de melhoria: bug, lacuna ou melhoria achada por quem consome o kit se corrige aqui, com teste que falha primeiro, gates verdes e um PR agrupado com entrada de versão. Merge sem squash.
- Pendência achada é corrigida no mesmo turno, sem perguntar.
