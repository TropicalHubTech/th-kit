# Resposta, trabalho do agente e ações com efeito

Leia ao mostrar a resposta, a rolagem, as ferramentas, um trabalho longo ou uma ação que muda dado. Animação e estabilidade: `th-ui-telas` (`movimento-e-transicoes.md`, `estabilidade-de-renderizacao.md`, `velocidade-percebida.md`).

## 1. Rolagem enquanto a resposta chega

Comparadas três soluções: grudar no fim e seguir o texto, ancorar o pedido no topo e deixar a resposta crescer para baixo, e não rolar nunca. Grudar no fim faz quem lê perseguir o texto e, ao terminar, subir à procura do começo. Não rolar deixa o pedido recém-enviado fora de vista. **Com agente, ancore o pedido.**

- **Ao enviar,** a transcrição rola uma vez até o pedido ficar perto do topo (uns 24 px de folga); o último turno reserva altura mínima igual à área visível menos o pedido, e a resposta preenche esse espaço sem mover nada.
- **Daí em diante a tela não anda sozinha.** Quem rolar até o fim passa a acompanhar; subir mais de 24 px solta.
- **Entre pessoas** a âncora é o fim: mensagem nova só rola quem já está no fim.
- **Abrir uma conversa** vai direto ao fim, sem animação, com as últimas mensagens desenhadas e um botão para as anteriores; com mensagem não lida, ao divisor de não lidas; vinda da busca, à mensagem achada.
- **Botão de ir para o fim:** aparece quando o fim sai da vista, centrado acima do composer, e diz o que há lá embaixo (resposta em andamento, quantas novas, decisão esperando). Não cobre texto na coluna do painel e some ao chegar.
- **Nada acima da leitura empurra a linha que a pessoa lê:** mensagem antiga carregada, imagem que chega, bloco que abre ou recolhe corrigem a rolagem ou têm a caixa reservada.

## 2. Texto em andamento

- **Sinal em até 100 ms** depois do envio: um ponto ou linha de estado no lugar onde a resposta vai nascer, que se transforma no texto sem salto.
- **Palavras inteiras, no máximo uma atualização por quadro,** acrescentadas sem redesenhar o que já está. Sem letra a letra de enfeite e sem atrasar texto que já chegou.
- **Markdown nunca aparece cru:** marca aberta é desenhada como se fosse fechar; bloco de código nasce como bloco na primeira crase; link incompleto mostra só o texto; tabela aparece inteira, com uma linha de estado enquanto é montada, porque cada linha nova mudaria a largura das colunas. Bloco terminado não é desenhado de novo.
- **A altura não diminui** durante a resposta.
- **Resposta curta ou estruturada chega inteira.** Streaming é para texto longo de modelo lento.
- Sem `text-wrap: balance` ou `pretty` no parágrafo que está crescendo.

## 3. Formatos

- **Subconjunto fechado:** títulos (no máximo três níveis, de 18, 16 e 15 px), negrito, itálico, listas, citação, código, tabela, link. Nada de HTML do modelo.
- **Imagem e recurso externo não carregam sozinhos.** Um endereço montado pelo modelo pode levar dado embora. Imagem só do armazenamento do app; link externo mostra o domínio antes do clique e abre em outra aba.
- **Código:** barra com a linguagem e copiar; rola na horizontal, com a opção de quebrar linha; destaque quando o bloco fecha; acima de uns 400 px, recolhe com ver tudo. Copiar leva exatamente o conteúdo, sem número de linha nem símbolo de terminal.
- **Tabela:** rola dentro da própria caixa, cabeçalho fixo, números à direita com `tabular-nums`, copiar em formato de planilha; acima de 10 linhas mostra 10 e abre o resto ao lado. **Lista de registros do app não é tabela de Markdown:** é o componente do app.
- **Data, dinheiro e número** no formato de `formatar-dados.md`, inclusive dentro do texto do agente (a instrução dele diz isso).

## 4. Resposta longa

Comparadas três soluções: tudo na conversa, cortar com ver mais, e levar o que é entregável para uma peça ao lado. **A resposta não se corta:** o que se esconde não se lê, e a âncora no topo já resolve o começo. **Entregável que a pessoa vai editar, copiar ou reusar** (documento, mensagem, relatório, planilha) vira um cartão que abre ao lado, com versões; a conversa fica com o resumo do que mudou. A instrução do agente pede a conclusão primeiro e o tamanho do pedido.

## 5. Fontes e registros

- **Registro citado é ficha clicável** com o nome dele, e abre ao lado sem sair da conversa. A ficha mostra o estado atual do registro, ao vivo.
- **A fonte fica junto da frase que ela sustenta,** como marca numerada com o título real na dica; no fim, a contagem de fontes que abre a lista. Nunca o rótulo genérico de fonte.
- **Só entra referência que o servidor conferiu** (existe e a pessoa pode ver). Marca de fonte sem conferência dá confiança que ninguém deu.

## 6. Ações da mensagem

- **No último turno ficam à vista; nos anteriores aparecem no passar do mouse e no foco;** no toque, toque longo ou um botão de mais. Somem enquanto a resposta chega. A faixa já tem lugar reservado.
- **Copiar** copia o turno em texto e em formato rico, e confirma no próprio botão.
- **Refazer e editar e reenviar criam uma versão,** com o passo "1 de 2" no lugar; nada é apagado. **Pergunta e resposta trocam juntas:** a versão é do par, com um passo só no fim da resposta; passar a pergunta sem a resposta mostra uma conversa que não existiu. Comparadas sobrescrever, versão e conversa nova: a versão não perde a resposta que talvez era melhor e não espalha conversas.
- **Refazer nunca repete nem desfaz o que já teve efeito:** diga isso quando o turno anterior aplicou algo, e a ação volta a ser proposta.
- **Avaliação:** positivo e negativo; no negativo, motivos de um toque e texto opcional. Grava o turno inteiro para revisão e diz isso.

## 7. O trabalho do agente

Comparadas três soluções: registrar cada chamada à vista, um bloco recolhível com uma linha viva, e só um indicador girando. Registro cru enterra a resposta; o indicador mudo parece travado. **Bloco recolhível por turno.**

- **Enquanto trabalha,** uma linha diz o que está fazendo agora, nas palavras da pessoa, com a ação e o objeto dela, e troca no lugar. A partir de 10 s, mostra o tempo decorrido.
- **Os passos nascem recolhidos** sob a linha viva. Ao terminar, ela passa a dizer, no mesmo lugar e na mesma altura, o que foi feito e quanto durou; o que a pessoa abriu continua aberto, e nada se recolhe à vista dela, porque a resposta pularia. Abrir mostra os passos, cada um com ícone de estado, e o resultado de cada um. Passos iguais seguidos se juntam com a contagem.
- **Passo que falhou não se esconde:** a linha recolhida diz que houve falha.
- **O raciocínio,** quando o modelo entrega um resumo, fica recolhido e apagado, separado da resposta.
- **Nunca nome interno de ferramenta, argumento ou JSON.** Cada ferramenta declara o rótulo em andamento, o rótulo concluído, o ícone e o componente do resultado (`th-capacidades-base`). Ferramenta sem declaração é defeito.
- **Resultado é componente do app:** ficha de registro, lista compacta, gráfico, comparação. O mesmo componente das outras telas, na versão que cabe na coluna.
- **Pergunta do agente** vem com as opções em botões (2 a 5) e a saída de responder escrevendo; uma de cada vez. Enquanto espera, o estado da conversa é aguardando a pessoa, e nada finge trabalhar.
- **Trabalho longo** com várias etapas mostra o plano como lista (a fazer, fazendo, feito, cancelado), resumido acima do composer com a contagem real; segue se a pessoa fechar o chat e avisa ao terminar.
- **Subagentes** são linhas dentro do plano, cada um com o que faz, estado e tempo; dá para parar um ou todos.
- **Trabalho que mudou algo termina num resumo curto:** o que mudou, com as fichas, o que ficou de fora e por quê. Menor que o relato dos passos.

## 8. Ações com efeito: a proposta

Comparadas três soluções: diálogo de confirmação, o agente perguntando em texto, e um cartão na própria transcrição. O diálogo tira a conversa da vista e interrompe quem está escrevendo; o consentimento digitado é ambíguo e não diz sobre o quê. **Cartão na transcrição,** e quando ele sai da vista, uma linha acima do composer diz que há decisão esperando e leva até ele.

O cartão só aparece com o conteúdo completo: enquanto o agente ainda monta os dados, há a linha viva, nunca botões sobre valores pela metade.

### O cartão contém

1. verbo e objeto no título, com a ficha do registro;
2. **antes e depois** só dos campos que mudam, o antigo apagado e o novo em destaque; texto longo como comparação;
3. o que acontece fora do registro (quem é avisado, o que é enviado e para quem, com o texto);
4. se dá para desfazer;
5. três saídas: o botão principal repete o verbo, **ajustar** e **recusar**.

- **Ajustar** abre os campos no próprio cartão, com a mesma validação do formulário do app; aprova-se o que está na tela.
- **Recusar** aceita um motivo opcional, que volta para o agente.
- **O que tranquiliza é linha neutra:** dizer que nada muda antes da aprovação, quem aprova ou que falta rede não leva triângulo nem cor de alerta. A marca de alerta fica só para risco de verdade, ou deixa de ser vista quando importa.
- **A aprovação é o clique,** ligado ao conteúdo exato mostrado. Texto na conversa não aprova.
- **Mais de uma decisão esperando com alguma fora da vista:** a linha acima do composer conta só as que não estão na tela, diz se estão acima ou abaixo e leva à próxima. Só a primeira pendente tem o botão principal; as outras o ganham quando chega a vez delas.
- **Várias propostas** são uma lista com seleção por item e a soma do que vai acontecer; nunca aprovar tudo sem ver.

### Depois da decisão

Os botões dão lugar, no mesmo cartão e sem salto, a um estado: aplicando, aplicado (quem, quando, e desfazer se couber), recusado (com o motivo), ajustado e aplicado, expirado, desatualizado (o registro mudou: mostra o novo antes e depois e pede de novo), falhou (o que foi aplicado e o que não), sem permissão (quem pode aprovar). O cartão guarda o retrato do que foi decidido, mesmo que o registro mude depois. Aprovar duas vezes, ou em duas abas, aplica uma. A proposta vale até o registro mudar ou o prazo declarado passar, o que vier primeiro; expirada, o botão é pedir de novo.

### O que pede aprovação

- **Reversível e interno** pode ser aplicado direto, com desfazer e o registro do que mudou, se o assistente declarar assim.
- **O agente nunca faz sozinho** o que sai do app (mensagem, e-mail, publicação), apaga, mexe com dinheiro, permissão ou acesso, ou atinge muitos registros de uma vez.
- Quais ações caem em cada grupo é decisão de negócio, declarada no assistente. "Não perguntar de novo" só para as reversíveis, visível e desligável no painel de acesso.
