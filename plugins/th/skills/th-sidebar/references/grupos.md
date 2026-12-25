# Dividir a barra em grupos

Uma lista única funciona com cinco links e vira um amontoado com quinze, porque todos têm o mesmo peso: o que a pessoa abre vinte vezes por dia fica igual ao que ela configurou uma vez. O grupo diz do que cada item trata e deixa a pessoa pular o bloco inteiro com os olhos.

## Decidir os grupos

1. **Liste todos os itens do papel que vê mais.** É a barra dele que fica cheia primeiro; quem desenha com a conta de um usuário comum não vê o problema.
2. **Separe o uso diário.** De 3 a 6 itens que quase todo mundo abre todo dia ficam no topo, sem título e sem fechar. Na dúvida, o item não é de uso diário.
3. **Agrupe o resto pelo assunto, na língua de quem usa.** A pergunta é "onde a pessoa procuraria isto?", e não de que módulo, tabela ou time o item veio. Nome de uma ou duas palavras, que não repita o nome de um item nem de outro lugar do app (menu da conta, página de configurações).
4. **Ordene os grupos por frequência** e, dentro de cada um, também. Administração e configuração vêm por último.
5. **Confira o tamanho:** de 2 a 5 itens por grupo, no máximo 4 grupos. Grupo com 6 ou mais pede divisão, ou parte dele vira aba de uma página. Mais de 4 grupos pede trilho duplo (`modelos.md`) ou cortar itens.
6. **Corte antes de agrupar.** Item que é uma visão de outra tela vira aba dela; preferência pessoal vai para a página de configurações; o que se usa uma vez por ano se acha pela busca. Fechar um grupo não é desculpa para guardar o que não devia estar ali.

"Outros", "Geral", "Mais" e "Diversos" não são assunto: um grupo com esse nome é a lista solta de novo. Só dois níveis: grupo e item. Grupo dentro de grupo vai para a página.

A divisão é decisão de quem constrói: proponha a que os critérios acima dão, aplique e diga em uma linha o motivo. Pergunte só quando o nome de um grupo depende de como a empresa se organiza.

## Abrir e fechar

- **Todo grupo com título fecha.** O uso diário, sem título, nunca.
- **Estado inicial:** abertos os que a pessoa usa na semana; fechado o de administração. Com tudo no estado inicial, a barra do papel que vê mais cabe sem rolar numa janela de 900px de altura.
- **O app lembra a escolha** por pessoa e a aplica no primeiro desenho (cookie lido no servidor). Guarde só o que ela mudou: quem nunca mexeu segue o estado inicial, mesmo que ele mude numa versão nova.
- **Fechado, o grupo não esconde nada importante.** O título assume o destaque quando a página aberta está dentro dele, com `aria-current`, e mostra no eixo da direita a soma das contagens. Aberto, a soma some, porque cada linha mostra a sua.
- **Navegar não abre nem fecha grupo.** Chegar por busca ou link a uma página de um grupo fechado só destaca o título: a barra que se mexe sozinha tira as coisas do lugar.
- **Abrir traz o grupo para a vista.** No fim da barra os itens nasceriam abaixo da borda: enquanto o grupo cresce, a rolagem acompanha até ele caber inteiro, com folga para o esmaecer.

## Por papel e no celular

- **Só entra o que a pessoa pode abrir.** Grupo vazio some, com o espaço dele. Grupo com um item só perde o título e a seta, e o item fica no mesmo lugar, separado pelo mesmo espaço: título sobre uma linha diz a mesma coisa duas vezes.
- **Acesso que muda com o app aberto** acrescenta ou tira linhas dentro do grupo, sem trocar a ordem dos outros.
- **Barra inferior do celular não tem grupos:** ela leva só itens de uso diário, e os grupos ficam no menu da conta ou na gaveta. Por isso, item que está na barra do celular nunca fica dentro de um grupo que fecha. Na gaveta, os grupos são os mesmos.

## No código

- **Uma lista declarada só:** cada grupo com identificador estável, título, itens e se nasce fechado; cada item aponta para o cadastro de telas do app (nome, ícone, permissão), o mesmo que a busca e as migalhas usam. Um componente por link espalha a ordem pelo código e é o que deixa a barra crescer sem ninguém ver.
- **Um teste protege a lista:** toda tela que tem de estar na barra pertence a um lugar dela. Tela nova sem grupo reprova.
- **A ajuda anda junto:** texto que ensina a abrir uma tela diz em que grupo ela está.

## Acrescentar um item

1. Existe um grupo do mesmo assunto? Entra nele, na posição pela frequência.
2. Não existe? Procure antes uma página da qual o item seja aba.
3. O grupo passou de 5? Divida-o pelo assunto, em vez de criar um grupo de um item só.
4. Refaça a conta de altura com o papel que vê mais.
