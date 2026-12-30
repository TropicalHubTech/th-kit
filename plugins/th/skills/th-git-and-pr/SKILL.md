---
name: th-git-and-pr
description: >-
  Fluxo de git e pull request da Tropical Hub: um PR por repositório e por rodada, quando separar, gates locais, merge sem squash, o que fazer depois do merge e quais branches nunca se apagam. Use ao commitar, abrir, atualizar ou mergear PR, limpar worktree e branch, ou decidir se divide a entrega em mais de um PR.
---

# Git e PR

- **Um PR por repositório e por rodada**, mesmo com assuntos diferentes; o corpo traz as seções `## O que muda` e `## Como testar`. Separe só se o deploy exigir repositórios diferentes, por urgência, por risco de revert isolado ou por conflito grande.
- Subagente não abre PR da sua fatia: a sessão principal integra.
- Gates locais antes e um push só (verificação em `th-testes-ci`).
- PR para `homolog` publica um preview daquele commit; teste o fluxo nele antes do merge e crie o preview na mesma entrega se o repositório ainda não publica (`th-preview-homolog`).
- **Merge nunca é squash:** `gh pr merge <n> --merge` ou `--rebase`. O remoto bloqueia merge commit: avise o usuário.
- Checks verdes na branch de integração: mescle sem pedir. Nunca `--admin`, nunca para produção sem ordem.
- **Depois do merge:** atualize a branch de integração, remova o worktree (sem `--force`), apague a branch remota e a local (`-D` só com o PR `MERGED`).
- `master`, `main` e `homolog` nunca se apagam.
- Commits e PRs no idioma do repositório.
