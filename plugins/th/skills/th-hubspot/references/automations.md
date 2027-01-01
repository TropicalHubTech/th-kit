# Antes de gravar na HubSpot: nenhuma automação pode notificar

Uma automação dispara com o registro que entra pela API igual ao que uma pessoa cria na tela: um lote inteiro vira um e-mail por contato antes de alguém perceber, e e-mail enviado não volta.

Vale para toda gravação, de um registro ou de milhares: criar, atualizar, importar, associar, mover etapa, rodar script, carga ou migração. Vale também para subagente: o briefing repete a regra.

## 1. Rode a trava

```bash
python3 <pasta da skill>/scripts/automation-audit.py --portal <id do portal> --object <objectTypeId> \
  --set hs_pipeline=<id> --set hs_pipeline_stage=<etapa> --set hs_pipeline_stage=<outra etapa> \
  --set hs_object_source=INTEGRATION
```

- Uma execução por objeto gravado (ticket `0-5`, contato `0-1`, negócio `0-3`), inclusive o que é criado de carona, como o contato de um ticket.
- `--set` recebe **todos** os valores que os registros podem ter. Valor esquecido esconde automação.
- `--set propriedade=` (vazio) declara o que os registros não têm, como o canal de origem de um ticket criado pela API: corta a automação e o ramo que dependem disso. Só declare vazio o que foi conferido num registro já gravado, porque a HubSpot preenche propriedades sozinha.
- `--update` quando altera registro existente.
- Só a saída 0 libera. Saída 3 ou qualquer erro: não grave.

## 2. Leia cada automação apontada

O que a trava aponta é suspeita, não veredito. Antes de dizer a alguém que ela envia, ou de pedir para desligar, siga o caminho até a ação que envia, ramo por ramo, e diga quem de fato receberia.

`hubspot workflows get <id>`: critério de entrada, ações e o código, quando houver. Ela só entra no arquivo de `--reviewed` (uma por linha, `flowId:revisionId` e o motivo) quando o critério **prova** que o registro não entra. Suposição não conta. Automação editada muda de revisão e volta a bloquear.

As indiretas não bloqueiam, mas levam a outro disparo: criação de registro, lista e mudança de etapa. Rode a trava também para o destino.

## 3. Alcança e notifica: pare

Não grave. Leve a quem conduz a sessão o nome da automação, o que ela manda, para quem, quantas pessoas seriam atingidas e as saídas possíveis, como desligar durante a carga, excluir pela origem do registro no critério ou gravar sem o dado que a dispara. Desligar ou editar automação do cliente é decisão dele e só se faz com ordem. Anote o que foi desligado e devolva como estava no fim.

## 4. Prove com poucos antes do lote

Grave poucos registros, espere pelo menos dois minutos e confira no que foi gravado:

- contatos associados: `hs_email_last_send_date` e `hs_email_last_email_name` posteriores à gravação;
- tarefas associadas;
- histórico das propriedades com origem `AUTOMATION_PLATFORM`.

Qualquer um: pare. Conte envio pela data do último e-mail, não pelo contador acumulado, que um contato recriado herda do anterior. Com o envio já feito, conte as pessoas atingidas antes de informar qualquer número.

## 5. Carga longa

Rode a trava de novo antes de cada etapa, encadeada com a gravação, porque alguém pode ligar ou editar uma automação no meio.

## O que a trava não vê

Diga isto a quem conduz a sessão em vez de prometer cobertura total:

- aviso nativo da HubSpot ao proprietário atribuído, que depende das preferências de cada usuário;
- webhook e rotina de app ou integração instalada no portal;
- envio configurado fora de automações (pesquisa de satisfação, caixa de entrada, chat);
- automação clássica antiga que a CLI não lista.
