# E-mail de sistema pelo HubSpot

Código de login, redefinição de senha, confirmação e aviso são **e-mail transacional**. Nunca use e-mail de marketing para isso: ele depende de inscrição e descadastro, transforma o contato em contato de marketing e pode ser barrado pela assinatura. A API de envio único de marketing tem a mesma consequência; não serve para e-mail de sistema.

## 1. Antes de escrever código: o que o portal precisa ter

Confirme os quatro itens, nesta ordem, e diga ao usuário o que ficou não confirmado.

1. **Complemento de e-mail transacional** (add-on do Marketing Hub Professional ou Enterprise, contratado pelo cliente com o HubSpot; valor não confirmado, o cliente confirma com o HubSpot). Sem ele a API devolve falta de escopo mesmo com o escopo marcado no app. Na tela, em Marketing > E-mail > Criar e-mail, o tipo de assinatura "Transactional" só existe com o complemento.
2. **Escopo `transactional-email`** no app privado ou na chave. Marcar o escopo na lista não prova que vale: teste com chamada real (item 2).
3. **Domínio de envio autenticado** (DKIM e SPF) e o remetente que o cliente quer ver. Escolha de remetente e de domínio é do cliente.
4. **Modelo e e-mail publicados** (itens 4 e 5) e o id numérico do e-mail em variável de ambiente.

Documentação a ler antes de afirmar algo ao cliente: a página de e-mail transacional da base de conhecimento e o guia de envio único na documentação de desenvolvedor. Preço e regras mudam; cite como "confirmar com o HubSpot".

## 2. Teste de escopo sem enviar nada

Duas chamadas somente de leitura ou inofensivas, com o token que o código vai usar:

- `GET /marketing/v3/transactional/smtp-tokens`
- `POST /marketing/transactional/<versão>/single-email/send` com `emailId` inexistente e destinatário de domínio inválido (`.invalid`).

Resultado `403` com `MISSING_SCOPES` e `requiredGranularScopes: ["transactional-email"]`: escopo ausente **ou** complemento não contratado. Qualquer outro erro (e-mail não encontrado, destinatário inválido) significa que escopo e complemento estão corretos. Se o escopo já está salvo no app e o 403 persiste por alguns minutos, a causa provável é o complemento: pare de tentar e leve ao usuário. Um escopo de marketing funcionando (listar e-mails devolve 200) não prova o transacional.

## 3. Envio no código

- Endpoint: `POST https://api.hubapi.com/marketing/transactional/<versão datada>/single-email/send`, escopo `transactional-email`. Use a versão datada documentada; a rota legada `/marketing/v3/transactional/single-email/send` ainda existe. Resposta assíncrona com `statusId`, consultável em `GET /marketing/v3/email/send-statuses/<statusId>`.
- Corpo: `emailId` (inteiro), `message` (`to` e um `sendId`), `customProperties` (mapa de chaves para valores em texto ou número) e `contactProperties` vazio. Algumas versões exigem `cc`, `bcc` e `replyTo` como listas vazias: siga o esquema da versão escolhida.
- **`sendId` novo a cada tentativa** (UUID): um `sendId` repetido faz o HubSpot descartar um reenvio legítimo.
- **Nunca mande `contactProperties`** com dado pessoal: o que vai ali é gravado no contato. Só `customProperties`, que existem apenas para renderizar o modelo.
- Timeout curto (cerca de 10 s). Erro tipado que carrega **só o status HTTP**: o corpo de erro pode ecoar o endereço do destinatário.
- Quem pede o e-mail (login, recuperação) recebe resposta idêntica exista ou não o endereço, e o envio roda depois da resposta. Falha de envio vira aviso de log sem e-mail, código nem token; 429 e 5xx são transitórios.
- Arquitetura: uma interface de envio com implementações trocáveis por variável de ambiente (console para desenvolvimento, HubSpot para produção); produção recusa subir sem o provedor real e sem o id do e-mail; validação das variáveis no start. Teste com `fetch` injetado, sem rede, cobrindo URL, método, cabeçalhos, corpo, `sendId` único, ausência de dado pessoal em log e falha que não vaza para o usuário.

## 4. Modelo HTML (Design Manager)

Detalhes e esqueleto em `email-modelo-html.md` (nesta mesma pasta). Pontos que quebram o upload ou o resultado:

- O comentário inicial `templateType: email` com `label` é obrigatório.
- O validador do portal exige no rodapé o nome, o endereço (rua, cidade e estado) da empresa pelas variáveis de configuração do site e um tag de descadastro, mesmo para modelo que será transacional.
- Variáveis do envio entram como `{{ custom.<chave> }}`, com a mesma chave usada em `customProperties`.
- Visual com as cores, o logo e o raio do design system do cliente; tabelas e CSS em linha; logo em PNG público (SVG não renderiza em vários clientes de e-mail).

## 5. Passo a passo pela CLI

1. **Logo:** `hs filemanager upload <arquivo> <nome-do-arquivo-no-destino> --account <conta>`. O segundo argumento é o **caminho do arquivo de destino, não uma pasta**: se for só um nome de pasta, o HubSpot cria um arquivo com esse nome na raiz. Arquivo dentro de pasta recém-criada pode devolver 404 na CDN por um tempo; suba na raiz ou espere. Só use a URL depois de `curl -I` devolver 200. O arquivo precisa estar com acesso público.
2. **Modelo:** `hs cms upload <arquivo.html> /<pasta>/email-templates/<nome>.html --account <conta>`. Se faltar tag exigida, o upload falha com a lista do que falta.
3. **Rascunho do e-mail:** `POST /marketing/v3/emails` com `name`, `subject`, `language`, `from`, `emailTemplateMode: DESIGN_MANAGER` e `content.templatePath`. **A API cria sempre e-mail comum em lote**: `isTransactional` e `subcategory` enviados na criação são ignorados, e um `PATCH` também não muda o tipo.
4. **Tipo transacional e publicação: só na tela.** Abrir o rascunho, escolher o tipo de assinatura "Transactional" (exige o complemento) e publicar. O id do e-mail é o campo `id` da resposta, e o mesmo número que aparece na URL do editor.
5. Gravar o id em `<NOME>_EMAIL_ID` no ambiente, não no código.

Tudo que a CLI cria no portal do cliente (arquivo, modelo, rascunho) é novo e fica registrado na entrega, com id e caminho; se foi criado por engano e é seu, apague pelo id. Nunca apague nem altere o que não foi você que criou.

## 6. Navegador

Só para o passo que nem a CLI nem a API fazem. Os diálogos de criação do HubSpot não aparecem na árvore de acessibilidade, e captura de tela pode dar timeout quando o renderer está pesado. Leitura de texto da página costuma funcionar. Depois de duas ou três falhas, pare e entregue ao usuário o passo exato a fazer na tela, em vez de insistir.

## 7. Alternativas sem o complemento

Apresente ao cliente as opções com custo e consequência de cada uma, com a sua recomendação; a decisão é dele: contratar o complemento (mantém tudo dentro do HubSpot e do domínio já autenticado), a API SMTP do HubSpot (também depende do complemento), ou um serviço externo de envio (por exemplo SES, Resend ou Postmark) com o domínio do cliente autenticado. Com serviço externo o modelo HTML é o mesmo, só muda o provedor atrás da interface de envio.

## 8. Teste e entrega

- Nunca envie e-mail real a terceiros para testar. Envio real só ao próprio usuário que conduz a sessão, com autorização, para conferir remetente, caixa de entrada (e spam), render no celular e `send-statuses`.
- Na entrega, diga o que foi provado (teste de escopo, upload validado, URL do logo 200, testes do envio) e o que depende de tela ou de contratação.
- Diagnóstico de sintomas em `email-diagnostico.md` (nesta mesma pasta).
