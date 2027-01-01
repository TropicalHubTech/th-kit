---
name: th-update-kits
description: >-
  Como conferir se os kits da Tropical Hub (`@tropicalhub/*`, como kit-auth, kit-queue e kit-mail) usados num projeto têm versão nova e como atualizar com segurança: ler o que mudou, subir a versão, aplicar o SQL, atualizar o guia do kit e provar com os testes. Use quando o aviso de versão nova aparecer no início da sessão, quando a pessoa perguntar se os kits estão em dia ou pedir para atualizar um kit, e quando um defeito de um kit já tiver sido corrigido numa versão mais nova.
---

# Atualizar os kits de um projeto

Versão nova de kit pode mudar tabela, login ou contrato. Por isso a atualização só começa com o ok da pessoa e vai numa branch e num pull request próprios, nunca misturada com a tarefa em andamento.

## Conferir

Na raiz do projeto, `bun outdated --filter '*' '@tropicalhub/*'` mostra a versão instalada e a mais nova de cada kit. Nada listado: está tudo em dia. Em projeto que não usa Bun, rode o `outdated` do gerenciador dele.

Diga à pessoa o que mudou para este projeto, não a lista inteira, e se há correção de segurança. Um kit atrasado sem relação com a tarefa não a interrompe.

## Atualizar

1. **Leia o que mudou** entre a versão instalada e a nova em `https://raw.githubusercontent.com/TropicalHubTech/th-kit/main/packages/<kit>/CHANGELOG.md`. Procure mudança de contrato, tabela nova e exigência para quem escreveu o próprio store. Em versão `0.x`, o número do meio pode quebrar contrato.
2. **Suba a versão** em cada `package.json` que declara o kit, com `bun add @tropicalhub/<kit>@<versão>` na pasta dele (`-d` se for dependência de desenvolvimento). O `bun update` sem `--latest` não passa de `0.3` para `0.4`. Kits que dependem um do outro sobem juntos.
3. **Banco:** se o kit traz pasta `sql/`, compare o arquivo com o que o projeto já aplicou e leve a diferença para uma migração do projeto. Em produção, a migração segue `th-zero-downtime-deploy`.
4. **Guia do kit:** se o projeto guarda as skills dos kits em `.claude/skills` ou `.agents/skills`, rode `bunx @tropicalhub/skills install` na raiz, para o guia corresponder à versão instalada.
5. **Prove:** tipos, lint e testes do projeto, mais a tela ou o fluxo que usa o kit. Se o projeto tem store próprio, rode a suíte de conformidade do kit.
6. **Pull request** com a versão de antes e a de depois, o que muda para o projeto e o que precisa rodar no banco.

Quebrou por defeito do kit: corrija no `th-kit`, pelo loop de melhoria de `th-core-capabilities`, em vez de contornar no projeto.
