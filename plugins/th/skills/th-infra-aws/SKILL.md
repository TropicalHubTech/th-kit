---
name: th-infra-aws
description: >-
  Regras da Tropical Hub para servidores AWS e EC2: entrar pelo SSM sem pedir acesso, máquinas e logs, limites de segurança, auditoria de instância, vigia de VPN, disk-guard, backup DLM, alertas ntfy e Slack com emoji, pegadinhas do SSM, e script longo com progresso visível. Use ao investigar ou mexer em servidor, VPN, disco, deploy, pm2, ou rodar backfill e lote.
---

## Servidores na AWS: os agentes entram pelo SSM, sem pedir acesso

Nunca diga "não tenho acesso ao servidor", "me passe o ssh" ou "rode `pm2 logs` aí": entre e olhe.

- **Como entrar:** se o MCP AWS estiver configurado neste ambiente (Claude: ferramenta de `run_script` do servidor `aws-mcp`, carregue a ferramenta se estiver diferida; Codex/Grok: o servidor `aws-mcp` do `config.toml`), use-o. Se não estiver, use a `aws` CLI (mesmas chamadas: `aws ec2 describe-instances`, `aws ssm send-command`, `aws ssm get-command-invocation`, sempre com `--region`). Entre pelo SSM, nunca por ssh. Lista de máquinas: `ec2 DescribeInstances` em **`sa-east-1`** (os servidores dos clientes estão lá; `us-east-1` tem só máquinas antigas). Comando no servidor: `ssm SendCommand` (`AWS-RunShellScript`, região da máquina) e depois `GetCommandInvocation` (espere o `Status` sair de `InProgress`); passe um `Comment` curto dizendo o que o comando faz.
- **Máquinas com perfil SSM:** confira o perfil em `DescribeInstances`. Se uma máquina não tiver perfil SSM, o SSM recusa: diga isso e peça o comando de contorno ao usuário, não "não tenho acesso".
- **O que fazer lá:** ler logs, `pm2 status`/`jlist`, `free -m`, `df -h`, `ss -ltnp`, conferir arquivos de deploy e de nginx, consultar processos, reproduzir um problema, e também alterar o que a tarefa exige (corrigir arquivo, reiniciar processo, limpar disco) quando o usuário mandou resolver ou a correção é o pedido. Diagnóstico é livre e sem pedir licença; para o que **escreve ou derruba** em servidor de cliente ou de produção, diga em uma linha o que vai rodar e por quê antes, e depois relate o antes e o depois.
- **Limites (valem sempre):** nunca imprimir segredo (`.env`, tokens, chaves; ao ler config, filtre a linha e corte o valor com `sed`); nada de `rm -rf` fora de pasta de log/temporário que você criou, nada de `kill -9` em processo que você não identificou, nada de apagar banco ou volume; antes de reiniciar qualquer coisa de cliente, olhe quem usa. Resposta do comando enorme: filtre no servidor (`grep`, `tail`, `sort | uniq -c`) em vez de trazer tudo.
- **Mostre o que fez:** ao relatar, diga qual máquina, quais comandos e o que cada um devolveu, e o horário em Brasília (o servidor está em UTC: converta, regra UTC-3 das instruções globais). Logs sem horário: diga que não dá para ligar a linha a um instante e proponha gravar horário.
- **Falha de acesso:** se a AWS recusar (credencial expirada, `AccessDenied`, instância sem agente SSM), diga o erro exato e qual passo falhou, e deixe o comando pronto para o usuário rodar com `! `; só então a dúvida volta ao usuário. Presumir falta de acesso sem tentar é erro (ver "Verificar sozinho antes de perguntar" em `th-ticket-investigation`).

## Infra e DevOps: servidores EC2

**Auditoria de uma instância (leitura, nesta ordem, antes de mudar qualquer coisa):**
1. **AWS:** `DescribeInstances` (tipo, `MetadataOptions`: IMDSv2 `required`), `DescribeInstanceCreditSpecifications` (T3 em `unlimited` cobra crédito extra: confira `CPUSurplusCreditsCharged` e `CPUCreditBalance` no CloudWatch), `DescribeVolumes` (tipo, tamanho, criptografia), `DescribeSnapshots` e `dlm GetLifecyclePolicies` (**backup**), `DescribeAddresses` (IP elástico em instância parada custa).
2. **Servidor (SSM, só leitura):** `df -hT` e `df -i`, `du -xh --max-depth=1 /`, `journalctl --disk-usage`, `free -m`, `systemctl list-timers`, `pm2 status`, `ss -tn` das conexões abertas, `/var/run/reboot-required`, `apt list --upgradable`, `unattended-upgrades` ativo.
3. **Antes de apagar, entenda quem já limpa:** o deploy já mantém só algumas releases por app e o pm2 já limita cada log (ex.: ~5 MB). Disco "cheio" de coisa legítima não se resolve apagando; resolve-se com rede de segurança e, se preciso, aumentando o volume.

**Padrões que valem para qualquer servidor nosso:**
- **Serviço "active" não é serviço saudável.** Todo serviço de conectividade (VPN, túnel, proxy) tem um **vigia** que mede o que importa (a interface existe? a porta do destino responde pelo túnel?), não só `systemctl is-active`. Modelo: timer de 30 s, 3 falhas seguidas, trava de 3 min entre reinícios e no máximo 4 por hora para não bloquear a conta no firewall do cliente.
- **Só reinicie o que já está inutilizável.** Nunca reinício "preventivo" de serviço saudável por onde passam pedidos: consulta lenta no banco parece ociosa (filas vazias, sem tráfego) e seria cortada. Sem reinício preventivo, o vazamento fica contido porque o vigia reinicia no primeiro sinal de falha.
- **Limite de arquivos abertos de serviço longo:** `LimitNOFILE=65536` em drop-in (`/etc/systemd/system/<serviço>.service.d/limits.conf`). No processo que já roda, aplique sem reiniciar com `prlimit --pid <pid> --nofile=65536:65536`.
- **Rede de segurança de disco:** timer diário de madrugada: abaixo de 75% só registra; de 75% faz limpeza segura (`apt-get clean`, `journalctl --vacuum-time=14d`, arquivo de `/tmp` com mais de 7 dias, logs rotacionados `.gz` com mais de 30 dias, cache do npm e `~/.cache` com mais de 30 dias); de 88% poda releases antigas (mantém as 2 mais novas, **nunca** a que um processo usa pelo `cwd` nem a do `current`). Passando disso, registra ALERTA para olhar humano. Teto do journal em 200 MB (`/etc/systemd/journald.conf.d/limit.conf`).
- **Backup de EBS não é opcional:** política do DLM, snapshot diário às 04:00 UTC (01:00 Brasília), guarda 7, alvo por tag `Backup=daily-7` no volume. O primeiro snapshot só existe depois da primeira janela: confira no dia seguinte (`DescribeSnapshots`), não declare "backup funcionando" antes.
- **Alerta de falha vai para o celular, não fica só no log:** serviço que lê o journal da VPN e do vigia, classifica em senha, certificado, rede, falta de recursos, reinício automático, vigia desistiu, outro, e manda "voltou" na recuperação. Canais: **ntfy** (tópico secreto em config, só texto genérico, sem nome de cliente nem trecho de log, porque o servidor é público) e **Slack** (webhook em config com modo 600, detalhe e nome da máquina só aqui). **Todo alerta leva emoji no título, nos dois canais:** 🚨 vigia desistiu, 🔄 reinício automático, 🔐 login ou senha, 📜 certificado, 📡 sem conexão, 📂 falta de recursos, ⚠️ outro erro, ✅ recuperou, 🧪 teste. O emoji vai escrito no título (não como `tags` do ntfy, que duplicaria); em alerta novo de outro serviço, siga a mesma ideia com um emoji por categoria. Mesmo aviso só repete a cada 30 min, com contagem. Só classifique como erro linha `ERROR`/`WARN` (a linha `INFO: Authenticated` casaria com "authenticat" e daria falso alarme de senha). Teste com linhas simuladas por `--stdin` e `TEST=1` (avisos saem marcados `[TESTE]`). Limite: não avisa se o próprio servidor ou a internet dele caírem (isso pede alarme de fora, CloudWatch). Segredo (webhook) colado pelo usuário no chat fica no histórico da sessão e nos parâmetros do `SendCommand` do SSM: avise e ofereça regenerar.
- **Todo script de manutenção nasce com `DRY_RUN`, limiares por variável de ambiente e `logger -t <nome>`** (log em `journalctl -t <nome>`). Teste três coisas antes de ligar o timer: caso saudável fica calado, caso de falha decide certo, trava anti-loop segura. Teste o ramo de reinício com um serviço de brinquedo (`systemd-run --unit=teste.service sleep 3600`, variável `UNIT=`), nunca derrubando o serviço real.
- **Escrita em servidor:** instale com `base64` pelo SSM (evita problema de aspas), `bash -n` antes de rodar, `daemon-reload`, e só então `enable --now` do timer. Confira depois que VPN, pm2 (`restarts=0`) e conexões ao banco continuam intactos.
- **Pendências que dependem de janela e de decisão (não faça sozinho):** reiniciar a máquina (kernel novo instalado mas rodando o antigo, uptime de meses), trocar tipo de instância (T3 com CPU média de ~3% parece grande, mas RAM manda: medir `free -m` antes), criptografar o EBS (exige novo volume), IP elástico preso em instância parada.

**Pegadinhas do SSM e do `run_script`:**
- `SendCommand` aceita `Comment` de **no máximo 100 caracteres**; no `dlm`, a `Description` também recusa vírgula e `=`.
- `GetCommandInvocation` logo após o envio pode devolver `InProgress`: espere (`asyncio.sleep`) ou busque o comando por `ListCommandInvocations` com filtro `InvokedAfter` (UTC) e `Comment`. Sem filtro, `MaxResults=1` pode trazer um comando antigo.
- `grep -c` sem achado sai com código 1 e o SSM marca `Failed` mesmo com a saída certa: use `|| true`.
- O SSM funciona com a VPN caída, porque o agente sai pela internet; pode usá-lo exatamente nesse caso.

## Deploy

Toda subida de versão segue `th-zero-downtime-deploy`: ninguém fica fora do ar e quem está com a tela aberta é avisado da versão nova.

## Scripts longos (backfill, migração, sincronização, lote)

- Cores e emojis com moderação (✅ ❌ ⚠️ 🔄; `chalk` em Node, `rich` em Python).
- Progresso que funcione **sem terminal interativo** (barra animada não imprime em arquivo ou painel): no mínimo uma linha de log por etapa (`[12 de 30] 🔄 dia AAAA-MM-DD, 729 atividades`), com horário, contagem, porcentagem e estimativa; barra só se `process.stdout.isTTY`.
- Termine com resumo colorido (lidos, gravados, pulados, erros); simulação por padrão e `--apply` para gravar.
- Ao rodar, o usuário precisa **ver** o andamento no painel da tarefa, sem perguntar: siga `th-visible-progress`. Nunca `nohup ... > arquivo &`, nunca mudo.
