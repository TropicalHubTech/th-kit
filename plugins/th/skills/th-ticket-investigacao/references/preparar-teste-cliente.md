# Preparar o teste para o cliente

O cliente não monta cenário. Quando a entrega é testável, nós deixamos o caso pronto, no mesmo estado do relato, e ele só abre e confere. Passo a passo longo que começa em "crie uma cotação, adicione itens, converta..." é trabalho devolvido ao cliente: só vale para o que ele realmente precisa fazer, que é a ação testada.

## 1. Monte por API, nunca clicando

- **Nada de navegador para montar dado.** Abrir a tela e clicar é lento, frágil e não deixa registro. Use a CLI do CRM e a API do ERP; o navegador só serve para conferir a tela depois, se der.
- **CRM (CLI `hubspot`):** `HUBSPOT_PORTAL_ID` explícito; criar o registro no funil de homologação, com as associações (empresa, contato) e a pessoa que vai testar como proprietária; atualizar propriedades com `--dry-run` e depois `--digest` e `--confirm` quando a CLI pedir. Releia o registro depois.
- **ERP (qualquer um, só homologação):** o cliente pode ter SAP ou outro ERP. Use o jeito que o próprio projeto da API já usa para falar com o ERP (cliente HTTP, SDK, credenciais do `.env` de desenvolvimento lidas dentro do processo, num script em `/tmp`), sem inventar outro caminho. Nunca imprima credencial. Confira o ambiente antes de gravar: host e base de homologação, nunca os de produção (compare o host por hash se os nomes forem iguais e confira a numeração dos documentos). Leitura de apoio no banco do ERP só com `SELECT` (ou o equivalente de leitura).
- **Nunca em produção** e nunca com dado de cliente real: o cenário usa cliente e itens do ambiente de teste.

### Se o ERP for SAP Business One

- **Escrita pela Service Layer de homologação, usando o cliente HTTP do projeto como ele já é.** Ele é o jeito como a API conversa com esse servidor todos os dias; certificado vencido ou autoassinado na homologação é comum e não é problema nem motivo de parar, de abrir pedido de renovação ou de pedir autorização. Não troque nem reconfigure o cliente do projeto, e não faça um teste "mais seguro" por fora que falhe por causa disso.
- Confira só o que importa: o host da Service Layer e o do banco de homologação são diferentes dos de produção (hash do host), e a numeração dos documentos bate com a de homologação.
- Leitura de apoio no HANA só com `SELECT`; o histórico por versão do documento (`ADOC`/`ADO1`) mostra o antes e o depois de cada gravação.

## 2. Clone um molde, não invente

1. Ache no ambiente de teste um documento que já esteja no estado que o caso precisa (ex.: parcialmente convertido, com aprovação pendente, com anexo).
2. Leia-o inteiro, remova campos somente leitura, nulos e vazios (o ERP recusa string vazia em campo com lista de valores) e grave um novo, trocando só o que identifica: vínculo com o registro do CRM, datas, comentário.
3. Marque tudo como teste no comentário ou no nome ("TESTE <ticket> - pode excluir"), para ninguém confundir.
4. Se o ERP recusar, leia a mensagem e ajuste **um campo por vez**, copiando o valor do molde. Validações de add-on costumam cobrir: fatores x quantidade (o produto tem de bater exatamente), data de entrega não menor que a do documento, imposto, incoterms, comprimento mínimo. Não chute valor.
5. Para criar o estado derivado (pedido a partir de linhas da cotação, por exemplo), clone também o documento derivado de um molde e aponte para o novo documento base.

## 3. Vincule e confira

- Preencha no registro do CRM as propriedades de vínculo que a tela lê (id e número do documento, cliente, filial, contato, vendedor) copiando as de um registro de referência, e confira que o documento do ERP aponta de volta para o registro.
- **Releia tudo antes de afirmar "está pronto":** status do documento, estado de cada linha, valores, vínculos nos dois lados.
- Se não abriu a tela com o cenário, diga isso ao usuário: é um limite conhecido, não um detalhe.

## 4. Prove o gatilho

Quando o cliente testa já com o ajuste, o teste dele passa sempre e não mostra o defeito. Por isso, no mesmo cenário, **prove você mesmo o antes e o depois**: reproduza a falha com o comportamento antigo (ex.: o valor que a produção enviava é recusado) e mostre que o comportamento novo passa, relendo depois para confirmar que nada foi gravado errado. Relate as duas pontas ao usuário. Se não conseguiu provocar o gatilho pelo fluxo real da tela, diga qual parte provou por API e qual não provou.

## 5. O que vai na mensagem ao cliente

O objeto de teste é uma facilidade que oferecemos, não uma obrigação do cliente. A mensagem traz **os dois caminhos**:

**A. Com o que deixamos preparado**
- Uma frase dizendo que deixamos o cenário pronto e que ele pode usá-lo.
- Link direto do registro de teste.
- O estado de partida em uma frase, em palavras da tela (o que já existe no registro e o que ainda está aberto).
- Passos curtos, só ações e rótulos da tela, e o que ele deve ver no fim.

**B. Sem o que deixamos preparado**
- Uma frase dizendo que, se ele preferir testar com um registro dele (de teste), também dá.
- O que o registro precisa ter para o teste valer (o estado de partida, descrito em palavras da tela, conforme o caso), e o ambiente onde fazer.
- Os mesmos passos da ação testada e o resultado esperado, escritos de modo que sirvam com qualquer registro nesse estado, sem depender de id, número ou nome do que preparamos.
- Se montar o estado exige muitos cliques, diga o caminho mais curto para chegar nele.

Nunca deixe o cliente sem o caminho B: o objeto preparado pode ter sido alterado, apagado ou não servir ao caso dele. Nada de id interno, nome de campo, nome de tabela ou de script. Siga a skill `th-mensagem-cliente` para o resto.

## 6. Registro, autorização e limpeza

- Criar registro de teste em homologação a pedido do usuário é permitido; liste antes o que vai criar. Escrita em propriedade espelhada do ERP, mudança em dado existente de outra pessoa ou exclusão exigem ordem explícita.
- **Nunca exclua** o que criou: documento de ERP não se apaga, e fechar pode exigir motivo. Registre tudo o que foi criado (ambiente, tipo e ids) na resposta ao usuário e no comentário da issue, para a limpeza ser de quem decidir.
- Apague seus scripts e arquivos temporários ao terminar (nomes literais, sem glob) e feche abas de navegador que abriu.
