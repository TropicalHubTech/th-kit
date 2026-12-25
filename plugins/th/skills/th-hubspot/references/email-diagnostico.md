# Diagnóstico de e-mail transacional no HubSpot

| Sintoma | Causa provável | O que fazer |
|---|---|---|
| `403 MISSING_SCOPES` com `transactional-email` mesmo com o escopo salvo no app | Complemento de e-mail transacional não contratado, ou escopo no app errado | Conferir na tela se o tipo "Transactional" existe; conferir que o token do ambiente é o do app editado (os primeiros caracteres da chave); levar a contratação ao cliente |
| Listar e-mails (marketing) dá 200 e o envio transacional dá 403 | São escopos diferentes | Não concluir que o transacional funciona; fazer o teste do item 2 da skill |
| `hs filemanager upload` "com sucesso" mas o arquivo está na raiz com o nome da pasta | O destino é o caminho do arquivo, não da pasta | Subir com o nome final do arquivo; apagar o arquivo criado por engano |
| URL pública do arquivo em 404 logo após subir para pasta nova | Atraso da CDN em pasta nova | Subir na raiz ou esperar; só usar a URL com 200 |
| Upload do modelo falha: falta nome, endereço ou tag de descadastro | O validador do portal trata o modelo como e-mail com exigências legais | Acrescentar as variáveis de configuração do site e o tag de descadastro no rodapé |
| E-mail criado por API aparece como lote e não transacional | A API ignora o tipo na criação e no `PATCH` | Definir o tipo "Transactional" na tela e publicar |
| Envio responde 200 mas o e-mail não chega | Domínio ou remetente não autenticado; barrado como spam; `sendId` repetido | Consultar `send-statuses`, conferir DKIM e SPF e o remetente, usar `sendId` novo |
| Reenvio some em silêncio | `sendId` reutilizado | Gerar UUID por tentativa |
| Dado pessoal apareceu no contato do HubSpot | `contactProperties` preenchido | Enviar só `customProperties` |
| Erro de API ecoa o e-mail do usuário nos logs | Log do corpo de erro | Registrar só o status HTTP |
| Chrome: captura de tela com timeout, diálogo invisível | Renderer pesado e diálogo fora da árvore de acessibilidade | Parar após poucas tentativas e passar o passo ao usuário |
