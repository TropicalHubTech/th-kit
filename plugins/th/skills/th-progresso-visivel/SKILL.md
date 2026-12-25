---
name: th-progresso-visivel
description: Regra da Tropical Hub para toda tarefa em segundo plano mostrar a quem espera algo útil enquanto roda - barra com porcentagem, quanto já foi, quanto falta e o tempo restante quando dá para medir; a etapa atual e o tempo decorrido quando não dá. Uma tarefa só, que trabalha e mostra, com o script pronto (progress.py). Use SEMPRE antes de colocar qualquer comando em segundo plano (build, suíte de testes, deploy, download, cópia, backup, migração, lote, geração de vídeo ou de arquivo, espera por serviço), ao escrever script longo, ao briefar subagente que vai rodar um, e quando perguntarem quanto falta, a porcentagem, "como estamos" ou se travou.
---

# Tarefa em segundo plano mostra o andamento

Quem abre o painel da tarefa quer saber três coisas: está andando, quanto falta, e se deu errado. Painel vazio responde "não sei" às três. O painel só mostra o que o comando escreve na própria saída; ele não calcula nada.

## Antes de rodar

1. **Vai passar de uns 30 segundos?** Se não, rode direto, sem barra.
2. **Dá para medir?** Procure um total conhecido e uma contagem barata do que já foi (tabela abaixo). Deu: barra, porcentagem e tempo restante.
3. **Não dá?** Etapa atual e tempo decorrido. Nunca invente porcentagem, nem divida o tempo por uma estimativa: barra que chega a 90% e fica parada engana mais que a falta dela.
4. **Uma tarefa só.** O mesmo comando trabalha e mostra. Tarefa separada só para olhar deixa duas no painel, e a pessoa não sabe qual pode parar.
5. **Nome da tarefa** em português, dizendo o que ela entrega, para se reconhecer na lista.

## O que medir

| Tarefa | Já foi | Total |
|---|---|---|
| Testes | linhas de resultado no registro | testes listados antes de rodar |
| Vídeo ou imagem | quadros ou arquivos na pasta de saída | duração vezes quadros por segundo |
| Download, cópia, backup | tamanho do destino | tamanho da origem |
| Lote, migração, importação | registros gravados, lidos do registro ou de uma consulta leve | contagem feita antes de começar |
| Build, deploy, instalação | etapas concluídas, se o comando as escreve | número de etapas; se não for fixo, mostre só a etapa atual |
| Espera por serviço externo | não se mede | estado atual e há quanto tempo espera |

**Conte a menor coisa que anda.** Quadro, não trecho; registro, não lote; teste, não arquivo. Contagem que só sobe quando uma parte grande termina deixa a barra parada por minutos e parece travada, e o tempo restante sai errado, porque as partes têm tamanhos diferentes. Preparo demorado antes do primeiro item escreve a própria etapa.

A contagem roda a cada poucos segundos: tem de ser leve e só de leitura, nunca uma consulta pesada no banco ou no ERP do cliente.

## Como rodar

O script `scripts/progress.py` desta skill (Python 3, sem instalar nada) roda o comando, guarda a saída inteira num registro e escreve uma linha por vez. O código de saída é o do comando, então a notificação de fim continua certa; na falha, ele mostra o fim do registro.

```bash
# Com contagem própria
python3 <pasta da skill>/scripts/progress.py --total 7290 --unit quadros --count 'ls saida | wc -l' --log geracao.log -- ./gerar.sh

# Contando linhas do registro
python3 <pasta da skill>/scripts/progress.py --total 320 --unit testes --match '^(ok|not ok)' --log testes.log -- <comando de teste>

# Sem total: tempo decorrido e a última linha do comando
python3 <pasta da skill>/scripts/progress.py --log build.log -- <comando de build>
```

**Trabalho em várias etapas** é uma tarefa só, não uma por etapa: junte os comandos num script, some o total de todas e faça cada etapa escrever o nome dela ao começar. `--step '^[0-9]+ de [0-9]+:'` mostra a etapa atual ao lado da porcentagem, e a barra não recomeça do zero no meio.

`--every` muda o intervalo (10 segundos por padrão; use 30 ou 60 no que leva horas). Comando com `&&`, `|` ou variável vai dentro de `bash -c '...'`.

**Já está rodando sem barra?** Não reinicie. Abra o acompanhamento com `--pid <número>` no lugar do comando e diga à pessoa que são duas: a que trabalha, que não se para, e a que só mostra. A segunda acaba sozinha quando a primeira terminar.

**Script nosso, longo:** ele mesmo escreve o andamento, uma linha por etapa, com horário, contagem e estimativa. Aí não precisa do `progress.py`.

## Para a linha aparecer

- **Nada de `> arquivo` no comando da tarefa.** A saída some do painel. O registro completo fica no `--log`.
- **Uma linha nova por atualização.** Barra que se redesenha na mesma linha vira lixo em painel e em arquivo.
- **Sem `| tail` nem `| grep` no fim:** seguram tudo até acabar. Se precisar filtrar, `grep --line-buffered`. Python sem buffer: `python3 -u`.
- **Traço fino na barra.** Bloco cheio, empilhado linha a linha, vira um retângulo branco.
- **Nada sensível:** o painel e o registro não mostram chave, senha nem dado de cliente.

## Enquanto roda

- Prove que começou antes de dizer que está rodando (`th-session-hygiene`), e confira a primeira linha: ela mostra que a contagem funciona.
- Diga à pessoa, em uma linha, o nome da tarefa onde ela vê o andamento e a previsão **medida**, não chutada.
- **A pessoa nunca precisa perguntar.** O painel recebe uma linha nova a cada intervalo, mesmo quando a contagem não anda, porque o horário novo prova que a tarefa está viva. Passo demorado sem nada escrito é defeito: resolva antes de seguir.
- Avise na conversa, sem esperar pergunta, quando a etapa termina, quando algo falha e quando a previsão muda de forma relevante. Entre um aviso e outro, quem informa é o painel: não o leia em laço, porque isso gasta contexto e a notificação de fim chega sozinha.
- Pausa na contagem nem sempre é defeito (troca de etapa, fechamento de arquivo). O script avisa "sem avanço há"; ache o motivo antes de dizer que travou ou de parar a tarefa.
- A barra cobre só aquela tarefa. Se depois dela ainda há conferência ou publicação, diga isso junto da porcentagem.
- Subagente que roda tarefa longa recebe esta regra no briefing.

## Está pronto quando

A pessoa abre a tarefa e, sem perguntar nada, sabe quanto já foi e quanto falta, ou em que etapa está e há quanto tempo. No fim, a última linha diz que terminou ou o que falhou.
