/** A wrong declaration, found at boot. The message says what to change. */
export class MailDeclarationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailDeclarationError";
  }
}

export interface RenderedMail {
  html: string;
  /** The plain-text twin. Required. */
  text: string;
}

/** What the mailer knows about the one recipient a mail is rendered for. */
export interface MailRenderContext {
  /** The recipient's personal unsubscribe link. Set only for `optOut` templates, so a footer can print it. */
  unsubscribeUrl?: string;
}

export interface MailTemplateSpec<P extends Record<string, unknown>> {
  /** Unique name: `welcome`, `receipt`. */
  key: string;
  subject: string | ((props: P) => string);
  /** Props that must be present (not undefined, null or empty string) or the mail is refused before it is queued. */
  requiredProps: readonly (keyof P & string)[];
  render: (props: P, context: MailRenderContext) => RenderedMail;
  /** Marketing-like mail: the person may opt out. Suppression is consulted and unsubscribe headers are added. Default false. */
  optOut?: boolean;
  /** A label passed to the suppression check and sent as a tag. Default: the key. */
  category?: string;
}

export interface MailTemplate<P extends Record<string, unknown> = Record<string, unknown>> {
  readonly key: string;
  readonly requiredProps: readonly string[];
  readonly optOut: boolean;
  readonly category: string;
  /** Throws `MailTemplateError` naming every missing prop. */
  assertProps(props: unknown): void;
  render(props: P, context?: MailRenderContext): { subject: string } & RenderedMail;
}

/** A template was given the wrong props or produced an unsendable mail. Permanent: trying again gives the same result. */
export class MailTemplateError extends Error {
  constructor(
    message: string,
    readonly templateKey: string,
  ) {
    super(message);
    this.name = "MailTemplateError";
  }
}

const KEY = /^[a-z][a-z0-9._-]{0,63}$/;

/**
 * Declares a mail template, validated at boot:
 * `defineMailTemplate({ key: "welcome", subject: "Welcome", requiredProps: ["name"], render: ({ name }) => layout(...) })`.
 */
export function defineMailTemplate<P extends Record<string, unknown>>(
  spec: MailTemplateSpec<P>,
): MailTemplate<P> {
  const where = `defineMailTemplate("${spec.key}")`;
  if (!KEY.test(spec.key))
    throw new MailDeclarationError(
      `${where}: key must start with a lowercase letter and use a-z, 0-9, dot, dash or underscore.`,
    );
  if (typeof spec.render !== "function")
    throw new MailDeclarationError(
      `${where}: render is missing. Pass render: (props) => ({ html, text }).`,
    );
  if (typeof spec.subject !== "string" && typeof spec.subject !== "function")
    throw new MailDeclarationError(
      `${where}: subject must be a string or a function of the props.`,
    );
  if (!Array.isArray(spec.requiredProps))
    throw new MailDeclarationError(
      `${where}: requiredProps is missing. List the props render reads, or [] for none.`,
    );
  const required = [...spec.requiredProps] as string[];
  function assertProps(props: unknown): asserts props is P {
    const given = (props && typeof props === "object" ? props : {}) as Record<string, unknown>;
    const missing = required.filter(
      (name) => given[name] === undefined || given[name] === null || given[name] === "",
    );
    if (missing.length > 0)
      throw new MailTemplateError(
        `Template "${spec.key}" is missing required props: ${missing.join(", ")}.`,
        spec.key,
      );
  }
  return {
    key: spec.key,
    requiredProps: required,
    optOut: spec.optOut ?? false,
    category: spec.category ?? spec.key,
    assertProps,
    render(props, context = {}) {
      assertProps(props);
      const subject = typeof spec.subject === "function" ? spec.subject(props) : spec.subject;
      if (!subject.trim() || /[\r\n]/.test(subject))
        throw new MailTemplateError(
          `Template "${spec.key}" produced an empty subject or one with a line break (header injection).`,
          spec.key,
        );
      const rendered = spec.render(props, context);
      if (!rendered.html.trim() || !rendered.text.trim())
        throw new MailTemplateError(
          `Template "${spec.key}" must return both html and its plain-text twin.`,
          spec.key,
        );
      return { subject, ...rendered };
    },
  };
}

export interface MailRegistry {
  get(key: string): MailTemplate | undefined;
  keys(): string[];
}

/** The templates a process can send. Fails loud on a duplicate key. */
export function createMailRegistry(templates: readonly MailTemplate<never>[]): MailRegistry {
  const byKey = new Map<string, MailTemplate>();
  for (const template of templates as readonly MailTemplate[]) {
    if (byKey.has(template.key))
      throw new MailDeclarationError(
        `Mail template "${template.key}" is declared twice. Keys are unique: rename one.`,
      );
    byKey.set(template.key, template);
  }
  return { get: (key) => byKey.get(key), keys: () => [...byKey.keys()] };
}
