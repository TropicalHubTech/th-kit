---
name: th-zero-downtime-deploy
description: Regra da Tropical Hub para subir versão nova de qualquer app sem derrubar ninguém e avisar quem está com o app aberto - versão preparada ao lado da que atende, troca no proxy só depois que a nova responde, parada da antiga terminando o que fazia, volta automática se a nova falhar, migração que convive com a versão anterior, dado de pessoa fora da pasta da versão, e o aviso ao vivo de versão nova com botão de atualizar. Use ao escrever, mudar ou rodar um deploy, script de deploy, unidade systemd, proxy (Caddy, nginx), migração que vai para um ambiente em uso, e ao criar ou revisar o aviso de "o app foi atualizado".
---

# Deploy sem queda, com aviso de versão nova

Gente usando o app não fica fora do ar por causa de deploy, nem por um minuto, e não perde o que está fazendo. Vale para todo ambiente em uso: produção, e também homologação ou teste quando o time trabalha nele. Em plataforma que já faz isso sozinha (Vercel, serviços gerenciados com troca gradual), confira que ela faz e siga só a parte do aviso e da migração.

## O deploy

- **Um script versionado no repositório do app,** que todo agente usa; nunca só no servidor, nunca reinício do serviço à mão. Mudou o script, instale no servidor no mesmo trabalho. O `AGENTS.md` do projeto diz como chamá-lo.
- **Prepara ao lado:** baixa, instala e compila a versão nova numa pasta própria enquanto a antiga atende. Nada de compilar na hora de subir o serviço: é aí que o app fica fora.
- **Duas cópias, duas portas:** a nova sobe na porta livre (uma unidade por porta, por exemplo um modelo `app@<porta>` do systemd). O proxy só passa para ela depois que ela responde na rota de saúde e na página. Depois, a antiga recebe o sinal de desligar e termina as requisições em andamento.
- **Se a nova não responde,** ela é parada e a antiga continua atendendo; o deploy falha sem ninguém perceber, e o agente diz o motivo com o log.
- **Porta lida ao subir, nunca gravada na compilação:** duas cópias do mesmo build rodam em portas diferentes. Confira que nenhuma configuração do framework fixa a porta no pacote do servidor.
- **Migração que convive:** ela roda com a versão antiga ainda no ar, então só acrescenta (tabela, coluna que aceita vazio ou tem padrão, índice sem travar a tabela). Renomear ou apagar coluna, tabela ou valor leva duas versões: a primeira para de usar, a seguinte apaga. Cópia do banco antes de mudar tabela, onde o app faz cópias.
- **Dado de pessoa fora da versão:** arquivo enviado, fila de e-mail e envio em andamento ficam numa pasta compartilhada para a qual cada versão aponta. A pasta da versão é descartável e as antigas são apagadas.
- **Tempo real e filas:** as duas cópias convivem por alguns segundos. O canal ao vivo cai e volta sozinho para a cópia nova; tarefa de fila e rotina agendada não podem rodar em dobro por isso (trava ou idempotência).
- **Confere no ar:** depois da troca, a rota de saúde e uma página respondem pelo endereço público, e a versão anunciada é a nova.

## O aviso de versão nova

- **Toda compilação tem um identificador de versão,** o mesmo no pacote do navegador e numa rota da API que diz qual versão o servidor está servindo.
- **A tela compara as duas** sempre que a conexão ao vivo abre (a primeira vez inclusive, e a cada volta depois de cair). Diferentes: aparece o aviso. Em desenvolvimento, nunca.
- **O aviso diz que há uma versão nova e tem o botão de atualizar,** que recarrega a página. Ele não cobre o trabalho, não empurra o layout, não pisca, é anunciado com educação ao leitor de tela, convive com o aviso de conexão e pode ser deixado para depois. Deixado para depois, só volta quando chegar uma versão mais nova que aquela.
- **Nunca recarrega sozinho** por cima do que a pessoa está fazendo. O rascunho guardado (`th-ui-screens`) cuida do que estava sendo escrito.
- Telas pelo designer, seguindo `th-ui-screens`.
- O aviso e a troca de página se testam pelo Simulador do app (`th-simulator`), sem subir versão.

## Pronto quando

- Durante um deploy, uma requisição por segundo ao endereço público não recebe nenhum erro nem fica sem resposta.
- Uma janela aberta antes do deploy mostra o aviso logo depois da troca, sem recarregar, e o botão leva à versão nova.
- Um deploy de uma versão que não sobe deixa a anterior atendendo, sem queda.
