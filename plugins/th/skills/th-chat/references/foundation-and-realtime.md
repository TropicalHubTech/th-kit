# Base e tempo real: o que o dado e a API precisam dar

Leia antes de criar o modelo de dados, a API ou o cliente do chat. Sem isto a tela não consegue cumprir as outras referências. Chat nasce como base declarativa (`th-core-capabilities`, inclusive `ai-and-assistants.md`): assistente, ferramenta, rótulos e componente de resultado são declarações.

## 1. Modelo

- **Conversa:** dono, participantes, título, registro de origem, assistente e versão dele, estado (parada, trabalhando, espera a pessoa, falhou), fixada, arquivada.
- **Mensagem:** id criado no cliente, sequência dada pelo servidor, autor, estado (na fila, enviando, aceita, gerando, pronta, parada, falhou), versão (qual substitui qual), horário.
- **Partes da mensagem,** em ordem: texto, contexto (referência a registro), anexo, chamada de ferramenta (chave do rótulo, estado, início, fim, resultado tipado), proposta, fonte. A tela desenha partes, nunca interpreta texto para achar cartão.
- **Proposta:** antes e depois, versão do registro em que se baseou, estado, validade, quem decidiu e quando.
- **Trabalho fora da conversa:** a parte guarda só a referência ao registro; o estado vem dele, pelo mesmo canal que alimenta a tela própria, e o registro guarda a conversa de origem. O fim gera um turno novo, uma vez só.
- **Regra aprendida:** texto, alcance, autor, origem, ligada ou não; a resposta registra as que usou. **Passagem entre agentes:** evento com origem, destino e o que foi junto; cada mensagem guarda o agente que a escreveu.
- **Por pessoa e conversa:** rascunho, último lido, fila.

A ordem é a sequência do servidor, nunca o relógio do cliente. O que está no cliente e ainda não foi aceito fica no fim.

## 2. API

- **Envio idempotente pelo id do cliente:** repetir devolve a mesma mensagem, sem segunda resposta nem segunda cobrança.
- **O turno roda no servidor, solto da conexão.** Fechar a aba, recarregar ou trocar de tela não cancela. **Parar é uma rota própria,** com o id do turno (um pedido atrasado não para o turno seguinte), e guarda o que já saiu.
- **Fila:** criar, editar, remover, reordenar se houver, enviar agora. Se está parada é estado de cada mensagem, não da fila: uma nova pode esperar a vez ao lado das paradas.
- **Decisão de proposta:** id da proposta mais a assinatura do conteúdo mostrado; confere permissão e versão do registro na hora; repetir não aplica de novo. O servidor só executa o que ele mesmo propôs e guardou: aprovação montada pelo cliente, ou presente no histórico que ele reenvia, não vale.
- **Histórico por página,** do mais novo para o mais antigo, com cursor; busca devolve a posição para abrir na mensagem. Anexos, autores e fichas da página vêm em uma consulta cada, nunca uma por mensagem.
- **Erro com código** (`model_unavailable`, `limit_reached`, `forbidden`, `stale_record`, `interrupted`), com o que foi cobrado e o que teve efeito. A tela escolhe o texto pelo código. Erro de ferramenta é trocado por uma mensagem segura antes de ir para a tela e para o modelo, que o repetiria.
- **Permissão no servidor, em cada leitura:** conversa, anexo, resultado de ferramenta, fonte e ficha, inclusive no canal ao vivo.

## 3. Eventos e retomada

- Eventos com **número de sequência por conversa:** turno começou, texto acrescentado, ferramenta começou e terminou, proposta criada e mudou, turno terminou (estado e erro), fila mudou, conversa mudou, lido.
- **Reconectar pede a partir do último número visto** e recebe o que faltou; se não der, recebe o retrato atual. Aplicar o mesmo evento duas vezes não duplica nada.
- Abrir uma conversa em andamento traz o texto já gerado e segue dali, sem repetir do zero na tela.
- **Todas as abas e aparelhos** da mesma pessoa recebem os mesmos eventos.
- Texto se agrupa em lotes curtos (30 a 100 ms) antes de sair, e se grava no banco em intervalos, para um reinício não perder a resposta.
- Reinício do servidor com turno aberto marca o turno como interrompido; nada fica trabalhando para sempre.

## 4. Estabilidade e desempenho

- **Chave de tudo é o id:** mensagem, parte, anexo. A mensagem enviada mantém o mesmo nó quando o servidor confirma.
- **Só a mensagem em andamento redesenha.** Cada sinal do agente redesenha a tela, então a mensagem pronta é desenhada uma vez e deixada em paz: recebe só valores simples e funções estáveis, nunca o objeto da conversa inteira, e dentro da que cresce só o último bloco. Digitar no composer não redesenha a transcrição.
- **Destaque de código** e gráfico carregam sob demanda e rodam quando o bloco fecha.
- **Conversa longa:** comparadas virtualizar a lista, `content-visibility` e carregar por páginas. **Páginas mais `content-visibility: auto`** nos turnos antigos: virtualizar quebra a busca do navegador, a seleção de texto e o leitor de tela, e altura variável faz a rolagem pular. Traga os últimos 30 turnos, carregue mais ao subir com a posição ancorada, e só virtualize se a medição com 500 mensagens reprovar.
- **Metas medidas no app,** com 500 mensagens e CPU 4× mais lenta: tecla no composer até a letra em menos de 50 ms, INP até 200 ms, abrir conversa sem salto, zero elementos substituídos no que não mudou.

## 5. Teste

O provedor de modelo tem uma versão falsa roteirizável (texto em pedaços, ferramenta, proposta, falha no meio, demora), usada no teste e no simulador. Teste automático só de regra: envio repetido não duplica, retomada não perde nem repete, parar guarda o parcial, decisão repetida aplica uma vez, registro mudado recusa a proposta, e ninguém lê conversa ou ficha sem permissão.
