# Rascunho: nada do que a pessoa digitou se perde

Conexão cai, aba fecha, bateria acaba e o navegador recarrega. Quem preencheu um formulário longo ou escreveu um texto grande e perdeu tudo não confia mais no sistema. Todo app que fazemos guarda o que a pessoa digita como rascunho, desde a primeira versão, com ou sem internet.

## O que vira rascunho

- **Todo formulário de criar ou editar** e **todo texto longo**: descrição, comentário, resposta, nota.
- **Fica de fora:** busca e filtro, campos de segredo (senha, código de acesso, chave, número de cartão, código de segurança) e arquivo escolhido. O arquivo não se guarda, mas o nome dele fica, para a pessoa saber o que escolher de novo.
- **Pequeno o bastante para não valer:** escolha de um clique que já grava na hora (marcar, arrastar, trocar status). Ela não passa por rascunho; segue a regra de mudança otimista com desfazer.

## Onde se guarda

- **No navegador, sempre:** IndexedDB, que aguenta texto grande e não trava a tela. Use `localStorage` só como reserva, para pouca coisa. Grava a cada pausa curta da digitação (300 a 500 ms) e também ao esconder a aba e ao sair da página (`visibilitychange` e `pagehide`). Funciona sem internet.
- **No servidor, quando há conexão:** uma tabela de rascunhos da própria pessoa, com prazo de validade (30 dias, por exemplo). Ela serve para o rascunho seguir a pessoa para outro aparelho ou navegador e sobreviver a uma limpeza do navegador. Grave com espaçamento (a cada poucos segundos) e só o que mudou.
- **Quando os dois existem,** vale o mais recente.
- **A chave do rascunho:** pessoa + tipo de formulário + registro (o id do registro que se edita, ou do pai onde se cria). Na mesma conta, duas pessoas nunca veem o rascunho uma da outra. Ao sair da conta, o rascunho do navegador é apagado.
- **Dado restrito** (salário, valor de contrato) pode ir para o rascunho da própria pessoa, que já tem permissão para digitá-lo. Ele nunca vai para canal de tempo real nem para log.

## Como aparece

- **Voltar ao formulário traz o que estava lá,** sem perguntar. Um aviso discreto diz que o rascunho foi recuperado e de quando, e oferece descartar.
- **Um sinal pequeno e calmo** perto do rodapé diz o estado: guardando, guardado neste aparelho, guardado na conta. Nunca é um aviso piscando.
- **Fechar com rascunho não pergunta "tem certeza?",** porque nada se perde. A lista ou o botão que abre o formulário mostra que há rascunho ali.
- **Rascunho de algo que mudou enquanto isso:** se outra pessoa editou o registro depois do rascunho, a tela mostra os campos que mudaram e deixa a pessoa escolher, campo a campo, sem apagar nenhum dos dois.
- **Enviou e o servidor aceitou:** o rascunho some dos dois lugares. Recusado: o rascunho fica, e o erro aparece no campo.

## Sem conexão na hora de enviar

- **O formulário nunca se esvazia nem fecha** por falha de rede. Ele diz que está sem conexão e que vai enviar sozinho quando a conexão voltar.
- **Enviar de novo é seguro:** o id do registro nasce no navegador e o servidor trata o mesmo id como o mesmo envio. Assim, a fila reenvia ao voltar a conexão sem criar duplicado. Projeto sem id gerado no navegador usa uma chave de idempotência por envio.
- **A fila de envios pendentes** fica no navegador, aparece para a pessoa e sobrevive a recarregar a página. Se o servidor recusar ao voltar, o item vira rascunho com o erro no campo, nunca some.

## Base, não tela por tela

Rascunho é capacidade que se repete. Ela nasce como base (`th-core-capabilities`): um armazenamento local, uma tabela e uma rota de rascunhos da própria pessoa, e um gancho de formulário que liga um formulário à base com uma declaração (chave e campos excluídos). O formulário novo ganha rascunho só por declarar isso.

## Conferência

- Preencha um formulário grande, desligue a rede (DevTools, offline), recarregue a página e volte: tudo está lá.
- Ainda sem rede, envie: o formulário fica, diz que vai enviar sozinho, e ao religar a rede envia uma vez só.
- Abra o mesmo rascunho em outro navegador da mesma pessoa, com rede: ele aparece. Com outra conta, não aparece.
- Envie com sucesso e confira que o rascunho sumiu dos dois lados.

Formulário que perde o que foi digitado por falha de rede, recarga ou fechamento é **must-fix**. Formulário sem rascunho é **should-fix**.
