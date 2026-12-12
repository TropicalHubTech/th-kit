// Sign-in declared once and wired to the queue and the mail kits: kit-auth itself depends on neither.
import {
  type AccountDirectory,
  type AuthStore,
  defineAuth,
  type PasswordStorage,
} from "@tropicalhub/kit-auth";
import { createAuthRoutes } from "@tropicalhub/kit-auth/http";
import { defineMailTemplate, mailLayout, type MailProvider } from "@tropicalhub/kit-mail";
import { createMailer, type Mailer } from "@tropicalhub/kit-mail/queue";
import type { QueueStore } from "@tropicalhub/kit-queue";

export const codeMail = defineMailTemplate<{ code: string; minutes: number; isReset: boolean }>({
  key: "login-code",
  subject: ({ isReset }) => (isReset ? "Reset your password" : "Your sign-in code"),
  requiredProps: ["code", "minutes", "isReset"],
  render: ({ code, minutes }) =>
    mailLayout({
      title: "Your code",
      lang: "en",
      blocks: [
        { type: "code", value: code },
        { type: "paragraph", text: `It works once and expires in ${minutes} minutes.` },
      ],
    }),
});

export const createCodeMailer = (provider: MailProvider) =>
  createMailer({ provider, from: "Tool Shop <noreply@example.com>", templates: [codeMail] });

export interface ShopAuthOptions {
  secret: string;
  /** `createPostgresAuthStore(sql)` in production. */
  store: AuthStore;
  /** Your users table. */
  accounts: AccountDirectory;
  passwords: PasswordStorage;
  mailer: Mailer;
  queue: QueueStore;
}

export const createShopAuth = (options: ShopAuthOptions) =>
  defineAuth({
    secret: options.secret,
    store: options.store,
    accounts: options.accounts,
    methods: { code: true, password: { storage: options.passwords } },
    // Runs after the answer. The job carries the code until it is sent; kit-mail wipes it then.
    deliverCode: async ({ email, code, codeId, purpose, validForMinutes }) => {
      await options.mailer.enqueue(options.queue, {
        template: codeMail.key,
        to: email,
        props: { code, minutes: validForMinutes, isReset: purpose === "password-reset" },
        idempotencyKey: codeId,
      });
    },
  });

/** The sign-in routes beside one of your own, behind one reverse proxy. */
export function serveShop(auth: ReturnType<typeof createShopAuth>) {
  const http = createAuthRoutes(auth, {
    origins: ["https://shop.example.com"],
    clientIp: { trustedProxyHops: 1 },
    onError: (error) => console.error("auth", error),
  });
  return Bun.serve({
    routes: {
      ...http.routes,
      "/orders": {
        POST: async (request) => {
          if (!http.isAllowedOrigin(request)) return new Response(null, { status: 403 });
          const session = await http.authenticate(request);
          if (!session) return new Response(null, { status: 401 });
          return Response.json({ owner: session.account.id });
        },
      },
    },
    fetch: () => new Response("not found", { status: 404 }),
  });
}
