# @tropicalhub/kit-mail

E-mail declarativo: interface de provedor com quatro drivers (HTTP compatível com Resend, e-mail transacional do HubSpot, encaminhador SMTP de desenvolvimento, fake em memória), `defineMailTemplate` com registro validado na subida, layout responsivo com estilos em linha e gêmeo em texto puro, lista de supressão, cabeçalhos de descadastro e um `Mailer` que enfileira o envio pelo `kit-queue`. Sem texto de produto: modelos, marca e idioma são de quem consome.

## Provedor

```ts
interface MailProvider {
  name: string;
  send(message: MailMessage): Promise<SendResult>;
}
// MailMessage: { to, from, subject, html, text, replyTo?, headers?, tags?, attachments?, idempotencyKey?, template? }
// opcional: assertTemplates(keys), chamado pelo createMailer na subida
```

- `createResendProvider({ apiKey, baseUrl?, fetch?, timeoutMs? })`: `fetch` puro, qualquer API compatível com Resend. `idempotencyKey` vira o cabeçalho `idempotency-key`, `tags` viram `[{ name, value }]`.
- `createHubspotTransactionalProvider({ accessToken, emailIds?, envelopeEmailId?, apiVersion?, sendIdNamespace?, omitFrom?, baseUrl?, fetch?, timeoutMs? })`: trocar `createResendProvider` por ele é a única mudança do app (modelos, fila, supressão e descadastro iguais). O HubSpot só envia e-mail transacional já publicado no portal: `emailIds` liga a chave do modelo ao id (as props viram `customProperties`, lidas como `{{ custom.nome }}`; o layout é o do HubSpot) e `envelopeEmailId` usa um e-mail único que imprime `{{ custom.subject }}` e o corpo do kit (`html` e `text`; conferir no portal se o corpo precisa de `|safe`). Modelo sem id: o `createMailer` recusa na subida. Props têm de ser planas (texto, número, booleano, data), senão `hubspot_prop_not_flat`. Anexo: erro permanente `hubspot_attachments_unsupported`. Vários destinatários viram um envio cada. `idempotencyKey` vira o `sendId` (UUID estável por chave e destinatário; a deduplicação do HubSpot é permanente por portal, então ambientes que dividem o portal usam `sendIdNamespace` distinto). `tags` e `headers` não existem no HubSpot; o link de descadastro vai em `{{ custom.unsubscribe_url }}`. `contactProperties` vai sempre vazio. Erros dizem o conserto (403 `MISSING_SCOPES`: escopo `transactional-email` e complemento de e-mail transacional; 401: token). O resultado do envio é assíncrono (`statusId` vira o `id`).
- `createDevProvider({ smtp: "localhost:1025", outboxDir? })`: TCP do Bun, sem dependência, só aceita host de loopback; com `outboxDir` guarda `.html`, `.txt` e `.json` de cada mensagem. Sem nenhum dos dois falha na subida.
- `createFakeMailProvider()`: guarda em `sent`, repete o resultado para a mesma chave de idempotência como um provedor real, `attempts` mostra cada chamada, `failNextWith` e `failAllWith` roteirizam falhas. A fake é obrigatória nos testes e nunca vai a ambiente publicado.

Erro de entrega é tipado: `MailDeliveryError` com `kind: "retryable" | "permanent"`, `status` e `retryAfterMs`. Rede, 408, 409, 425, 429 e 5xx são `retryable` (o `Retry-After` do provedor é respeitado, com teto de 1 hora); 4xx e chave inválida são `permanent`. A mensagem leva só um código e o status, nunca o corpo da resposta, que pode repetir o endereço.

## Declarar um modelo

```ts
const receipt = defineMailTemplate<{ orderNumber: string; link: string }>({
  key: "receipt",
  subject: ({ orderNumber }) => `Receipt for ${orderNumber}`,
  requiredProps: ["orderNumber", "link"], // faltou algum: recusado antes de enfileirar, dizendo quais
  render: ({ orderNumber, link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      blocks: [
        { type: "heading", text: orderNumber },
        { type: "button", label: "Open", url: link },
      ],
    }),
  optOut: false, // true: marketing, consulta supressão e leva descadastro
});
```

`mailLayout({ title, lang, preheader?, brand?, blocks, theme? })` devolve `{ html, text }` a partir dos mesmos blocos (`heading`, `paragraph`, `button`, `list`, `code`, `divider`, `note`), então os dois nunca divergem. Todo texto é escapado, só links `http`, `https` e `mailto` passam, `lang` é obrigatório, as cores padrão têm contraste alto e o tema é parcial. Assunto com quebra de linha (injeção de cabeçalho) e modelo sem o gêmeo em texto são recusados. `createMailRegistry` rejeita chave duplicada.

## Enviar pela fila

```ts
import { createMailer } from "@tropicalhub/kit-mail/queue";
const mailer = createMailer({
  provider,
  from: "Shop <noreply@example.com>",
  templates: [receipt, promo],
  suppression,
  unsubscribeUrl: ({ address, category }) => link,
  onOutcome,
});
const worker = createWorker({ driver, jobs: [mailer.job], queues: { mail: 4 } });
await mailer.enqueue(store, {
  template: "receipt",
  to,
  props,
  idempotencyKey: `receipt:${orderId}`,
});
```

- O job `mail.send` roda na fila `mail` (laço e pool próprios), até 5 tentativas com recuo; a chave de idempotência do provedor é `mail.send:<id do job>`, estável entre tentativas (a chave passada ao `enqueue` só deduplica o job na fila).
- **Limpeza do payload:** o job é `sensitivePayload`; as props (um código de login, um link de redefinição) ficam enquanto uma nova tentativa pode precisar delas e são apagadas quando o e-mail sai ou morre. Um job morto não pode ser reenviado por operador, porque o conteúdo já foi apagado; enfileire de novo.
- Endereço inválido, duplicado ou do domínio reservado `.invalid` (conta anonimizada) é descartado; sem destinatário usável o job termina como `skipped`, não como falha.
- Modelo `optOut`: consulta `suppression.isSuppressed(address, { template, category })`, leva um destinatário por job (o link de descadastro é pessoal) e os cabeçalhos `List-Unsubscribe` e `List-Unsubscribe-Post` a partir de `unsubscribeUrl` (https obrigatório). `createUnsubscribeSigner(secret)` assina e verifica o token (HMAC-SHA256, não expira); a página e a tabela de supressão são do projeto. `createMemorySuppressionList()` serve aos testes.
- `onOutcome` recebe o resultado tipado: `succeeded` (com `result.status` igual a `sent`, com `id` e provedor, ou `skipped`, com `no_deliverable_recipient` ou `suppressed`), `retrying` ou `dead`. `mailer.deliver(payload, key)` roda a entrega sem fila, para testes e scripts.

## Para agentes de IA

O pacote leva a própria skill de agente em `skills/tropicalhub-kit-mail/SKILL.md` (com `references/`), além de `llms.txt`, `llms-full.txt` e este `AGENTS.md`. Instale as skills de todos os pacotes `@tropicalhub` presentes no `node_modules` com `bunx @tropicalhub/skills install`: o comando copia a pasta `skills/` de cada pacote instalado para o diretório de skills do agente. Sem o comando, aponte o agente para `node_modules/@tropicalhub/kit-mail/llms-full.txt`. A skill traz o modelo mental, o setup mínimo, os padrões certos, as armadilhas e como testar com o fake.

## A segunda feature

Outro e-mail é outro `defineMailTemplate` na lista `templates`; outro fornecedor é outro objeto `MailProvider`. O `Mailer` não é editado.

## Referência das exportações

<!-- exports:start (generated by `bun run docs:agents`, do not edit) -->

### `@tropicalhub/kit-mail`

- `function bareAddress(address: string): string`: The bare address inside `"Name <a@b>"`.
- `function classifyHttpStatus(status: number):`: HTTP status to retry decision, shared by HTTP providers.
- `function createDevProvider(options: DevProviderOptions): MailProvider`: Development driver: nothing leaves the machine.
- `function createFakeMailProvider(): FakeMailProvider`: Test driver: keeps every message in memory, never touches the network.
- `function createHubspotTransactionalProvider(`: HubSpot transactional single-send through `fetch`: no SDK.
- `function createMailRegistry(templates: readonly MailTemplate<never>[]): MailRegistry`: The templates a process can send.
- `function createMemorySuppressionList(): SuppressionList &`: An in-memory list for tests.
- `function createResendProvider(options: ResendOptions): MailProvider`: Resend (and any Resend-compatible API) through `fetch`: no SDK.
- `function createUnsubscribeSigner(`: Signs and verifies unsubscribe tokens (HMAC-SHA256, payload `{ e: address, c: category }` in base64url) with a secret of at least 16 characters (`minSecretLength` changes the floor; the default stays 16).
- `const DEFAULT_MAIL_THEME: MailTheme`: Neutral, high-contrast defaults (text on surface above 12:1, button text above 7:1).
- `function defineMailTemplate<P extends Record<string, unknown>>(`: Declares a mail template, validated at boot: `defineMailTemplate({ key: "welcome", subject: "Welcome", requiredProps: ["name"], render: ({ name }) => layout(...) })`.
- `interface DevProviderOptions`
- `function escapeHtml(value: string): string`
- `interface FakeMailProvider extends MailProvider`
- `interface HubspotTransactionalOptions`
- `function isPlausibleAddress(address: string): boolean`: A deliberately small check (one `@`, a dot in the domain, no spaces or angle brackets): the provider has the final say.
- `type MailBlock`
- `class MailDeclarationError extends Error`: A wrong declaration, found at boot.
- `class MailDeliveryError extends Error`: Delivery failure, typed for the worker: `retryable` (network, rate limit, provider 5xx) is worth another attempt; `permanent` (rejected address, invalid key, malformed message) never will be.
- `type MailDeliveryErrorKind`
- `function mailLayout(input: MailLayoutInput):`: Builds the html and its plain-text twin from the same blocks, so the two can never drift apart.
- `interface MailLayoutInput`
- `interface MailMessage`: One message ready for the wire.
- `interface MailProvider`
- `interface MailRegistry`
- `interface MailRenderContext`: What the mailer knows about the one recipient a mail is rendered for.
- `interface MailTemplate<P extends Record<string, unknown>`
- `class MailTemplateError extends Error`: A template was given the wrong props or produced an unsendable mail.
- `interface MailTemplateSpec<P extends Record<string, unknown>>`
- `interface MailTheme`
- `const NO_SUPPRESSIONS: SuppressionList`
- `function parseRetryAfter(header: string | null, now`: "120" (seconds) or an HTTP date to milliseconds, capped so a hostile header cannot park a job for days.
- `function parseSmtpTarget(value: string): SmtpTarget`: `"localhost:1025"` to a target.
- `const recipientsOf`
- `interface RenderedMail`
- `interface ResendOptions`
- `function safeUrl(value: string): string`: Only http(s) and mailto links are allowed in a mail; anything else (javascript:, data:) throws.
- `interface SendResult`
- `async function sendViaSmtp(`: Sends one message and resolves when the server accepted it (250 after DATA).
- `interface SmtpTarget`
- `interface SuppressionList`: Who asked not to receive a category.
- `interface UnsubscribeClaims`
- `function unsubscribeHeaders(`: The two headers for one-click unsubscribe.
- `interface UnsubscribeSigner`

### `@tropicalhub/kit-mail/queue`

- `function createMailer(options: MailerOptions): Mailer`
- `interface Mailer`
- `interface MailerOptions`
- `interface MailPayload`
- `type MailResult`
- `interface SendMailInput`

<!-- exports:end -->
