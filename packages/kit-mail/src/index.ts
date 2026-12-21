export { createFakeMailProvider, type FakeMailProvider } from "./fake.ts";
export {
  DEFAULT_MAIL_THEME,
  escapeHtml,
  mailLayout,
  safeUrl,
  type MailBlock,
  type MailColors,
  type MailFooter,
  type MailHero,
  type MailItem,
  type MailLayoutInput,
  type MailLink,
  type MailLogo,
  type MailTheme,
} from "./layout.ts";
export { createHubspotTransactionalProvider, type HubspotTransactionalOptions } from "./hubspot.ts";
export { createResendProvider, type ResendOptions } from "./resend.ts";
export {
  createDevProvider,
  parseSmtpTarget,
  sendViaSmtp,
  type DevProviderOptions,
  type SmtpTarget,
} from "./smtp.ts";
export {
  createMailRegistry,
  defineMailTemplate,
  MailDeclarationError,
  MailTemplateError,
  type MailRegistry,
  type MailRenderContext,
  type MailTemplate,
  type MailTemplateSpec,
  type RenderedMail,
} from "./template.ts";
export {
  bareAddress,
  classifyHttpStatus,
  isPlausibleAddress,
  MailDeliveryError,
  parseRetryAfter,
  recipientsOf,
  type MailDeliveryErrorKind,
  type MailMessage,
  type MailProvider,
  type SendResult,
} from "./types.ts";
export {
  createMemorySuppressionList,
  createUnsubscribeSigner,
  NO_SUPPRESSIONS,
  unsubscribeHeaders,
  type SuppressionList,
  type UnsubscribeClaims,
  type UnsubscribeSigner,
} from "./unsubscribe.ts";
