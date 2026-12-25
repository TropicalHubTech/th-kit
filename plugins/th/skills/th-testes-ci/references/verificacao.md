# Verificar

Verificar é rodar a mudança, não reler o código. Entregue evidência (comando e resultado), nunca só "funciona". Uma checagem que a própria mudança pode alterar para passar não é checagem.

## 1. Descubra o repositório (não assuma comandos)

- **Gerenciador de pacotes pelo lockfile:** `bun.lock`/`bun.lockb` (bun), `pnpm-lock.yaml` (pnpm), `yarn.lock` (yarn), `package-lock.json` (npm); `Gemfile.lock` (bundler); `uv.lock`, `poetry.lock`, `requirements*.txt` (Python); `Cargo.toml` (cargo); `go.mod` (go). Mais de um lockfile: pergunte-se qual é o oficial (README, CI, `packageManager` no `package.json`) em vez de escolher um.
- **Scripts disponíveis:** campo `scripts` do `package.json`, `Makefile`/`justfile`, `bin/`, `Rakefile`, `pyproject.toml`, e o que a CI roda (`.github/workflows`). O que a CI roda é o mínimo que precisa passar. Leia também o `AGENTS.md` e o `CLAUDE.md` do projeto.
- Use o comando que o projeto já define para teste, typecheck, lint, formatação e build. Se um deles não existir, diga "não existe" em vez de inventar um comando.

## 2. Escolha as verificações que se aplicam à mudança

| Mudança | Verificação |
|---|---|
| Qualquer código | testes relacionados, typecheck, lint e build, os mais baratos primeiro |
| Comportamento que o usuário vê | executar a aplicação e percorrer o fluxo (passo 4); teste E2E só se for fluxo crítico de ponta a ponta |
| Função com invariante clara (cálculo, dinheiro, parsing, encode/decode, idempotência, otimização que deve igualar a versão simples) | property test: JS/TS `fast-check`, Python `Hypothesis`, Rust `proptest`. Os casos gerados não carregam o viés de quem escreveu o código |
| Migração, reescrita, otimização | teste diferencial: a versão antiga é o oráculo; mesmas entradas nas duas (geradas ou amostra real), normalizando ruído irrelevante (espaços, ordem); toda diferença é investigada ou entra numa lista de mudanças aprovadas |
| Só texto, estilo ou configuração sem promessa de compatibilidade | nenhum teste novo; confirme que nada existente quebrou |

Não crie teste só para provar que a verificação aconteceu: siga a regra "Testes" das instruções globais (`CLAUDE.md`/`AGENTS.md`): só testa o que protege uma regra em que alguém confia; nunca testa ausência.

## 3. Rode, barato primeiro

1. Formatação e lint, depois typecheck, depois testes relacionados, depois a suíte completa se a mudança é ampla, depois build.
2. Leia a saída inteira. Aviso, info e sugestão contam como pendência, não só erro.
3. Falhou: corrija a **causa** e rode de novo. Após **três tentativas falhas na mesma verificação, pare e peça ajuda**, dizendo o que tentou e o que viu.

## 4. Execute como um QA (quando houver como)

- Suba a aplicação com o script do projeto (`dev`, `start`) e use-a: web pelo navegador (extensão Chrome ou Playwright), API com requisições reais, CLI com entradas reais, mobile ou desktop pelo meio que existir. PR para `homolog`: o endereço é o preview daquele commit (`th-preview-homolog`), não o localhost nem o host compartilhado.
- Percorra o caminho principal e os vizinhos: estado vazio, erro, entrada extrema, repetir a ação, voltar. Capture a tela ou a resposta e olhe de verdade.
- Respeite o limite de memória da máquina (aviso do hook `ram-watch`) e pare o que você subiu ao terminar.
- Não deu para executar (sem ambiente, credencial ou dependência externa)? Diga isso explicitamente. Nunca apresente como verificado.

## 5. Teste instável

Não pule, não repita automaticamente até passar, não adicione `sleep`. Investigue a causa (ordem dos testes, tempo, estado compartilhado, rede, relógio). Sem causa encontrada: remova o teste e documente o motivo na resposta e no commit.

## 6. Não mexa no juiz

Não altere testes, configuração de lint ou de tipos, nem regras de verificação para a mudança passar, a menos que o usuário peça explicitamente. Teste que parece errado: diga por quê e pergunte. Única exceção: teste que cobria um comportamento que o próprio usuário mandou remover (apague-o, ache quem ainda usava o comportamento e rode o que sobrou).

## 7. Relatório (formato fixo, curto)

- **Rodei:** `comando` → resultado (passou/falhou, contagens), um por linha.
- **Executei a aplicação:** o que percorri e o que vi (ou "não executei: motivo").
- **Não rodei ou não consegui:** o que ficou sem verificação e por quê.
- **Risco restante:** em uma frase.

Referência: https://claude.dev/blog/how-the-claude-code-team-thinks-about-verification/

## 8. Lacunas: feche na mesma entrega

Lacuna é o que você sabe que ficou sem prova. Feche-a: rode, quebre a regra numa cópia descartável e veja o teste falhar, ou traga a cobertura para o nível que é dono da regra. Confiar em outro branch, agente ou commit sem repetir a conferência não fecha. Só fica aberta a decisão do cliente ou o recurso que você não tem, dito em uma linha depois de tentar. A seção "o que verifiquei" do relatório lista o que foi provado e como.

## 9. Zero aviso, zero info, zero sugestão

Toda saída que não seja verde entra no trabalho (warn, info, sugestão, deprecação). Corrija no mesmo PR, mesmo em arquivo que não é seu e mesmo se já estava na base. Falso positivo comprovado: suprima na linha, com o motivo; nunca desligue a regra do projeto. "Só 2 infos antigas" é pendência.
