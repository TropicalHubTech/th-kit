# Tempo real como base declarativa

## Camadas

1. **Saída transacional (outbox)**: quem muda o estado grava o evento na mesma transação; a entrega nunca depende de o processo estar de pé naquele instante.
2. **Hub no servidor**: entrega a partir do outbox por notificação do banco mais varredura de segurança, sem consulta por conexão, lendo a linha pelo id exato para não pular id que confirmou depois.
3. **Canal declarado**: cada tipo de canal é declarado em um só lugar com: formato do nome, como autorizar (credencial por token, por sessão do dono, só administração), quais eventos circulam e o payload tipado de cada um. A autorização é conferida a cada inscrição e canal inexistente, malformado ou alheio dá a mesma resposta, para ninguém sondar ids. Criar canal novo é declarar, nunca editar o hub.
4. **Retomada**: o cliente informa o último id visto; o servidor reenvia o que faltou, ou pede releitura completa quando o histórico não é confiável. Evento carrega pouco: o necessário para a tela reconciliar, nunca dado sensível.
5. **Cliente do navegador** único: um socket por página, reconexão com recuo e variação, retomada, queda para consulta periódica quando o socket falha, ponto único de leitura do estado inicial e após lacuna.
6. **Limites padrão**: conexões por IP e total, inscrições por conexão, taxa e tamanho de mensagem, origem conferida, sessão reconferida em intervalo, contrapressão, encerramento limpo.

## O que uma feature nova deve precisar declarar

Nome do canal, regra de autorização, eventos e payloads. O resto vem da base.

## Em produção

O endpoint do socket sai no mesmo host da loja, com o proxy repassando o upgrade; cookie preso ao host não viaja para outro domínio.
