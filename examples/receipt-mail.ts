import { createWorker, defineJob, defineRecurring, type QueueDriver } from "@tropicalhub/kit-queue";
import {
  createHubspotTransactionalProvider,
  defineMailTemplate,
  mailLayout,
  type MailProvider,
} from "@tropicalhub/kit-mail";
import { createMailer, type Mailer } from "@tropicalhub/kit-mail/queue";

// A mail template is a declaration: key, subject, the props it needs, and how to render html with its plain-text twin.
export const receipt = defineMailTemplate<{ orderNumber: string; link: string }>({
  key: "receipt",
  subject: ({ orderNumber }) => `Receipt for order ${orderNumber}`,
  requiredProps: ["orderNumber", "link"],
  render: ({ orderNumber, link }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      blocks: [
        { type: "heading", text: `Order ${orderNumber}` },
        { type: "button", label: "View receipt", url: link },
      ],
    }),
});

export const createReceiptMailer = (provider: MailProvider) =>
  createMailer({ provider, from: "Tool Shop <noreply@example.com>", templates: [receipt] });

// Moving from Resend to HubSpot transactional mail is this provider alone: templates, queue and calls stay as they are.
// Each template maps to a transactional email already published in the HubSpot portal; its props fill `{{ custom.<name> }}`.
export const createHubspotReceiptProvider = (accessToken: string, fetchImpl?: typeof fetch) =>
  createHubspotTransactionalProvider({
    accessToken,
    emailIds: { receipt: 4126643121 },
    ...(fetchImpl ? { fetch: fetchImpl } : {}),
  });

// A job is a declaration too. attempts: 1 (the default) means a failure is never retried by itself.
export const chargeCard = defineJob({
  kind: "card.charge",
  queue: "external", // its own claim loop and pool: a slow gateway cannot starve the default queue
  schema: (value: unknown) => {
    const input = value as { orderNumber?: unknown };
    if (typeof input?.orderNumber !== "string") throw new Error("orderNumber must be a string");
    return { orderNumber: input.orderNumber };
  },
  handler: async ({ payload }) => ({ charged: payload.orderNumber }),
});

export const nightlyCleanup = defineJob({
  kind: "cleanup.nightly",
  schema: (value: unknown) => value as Record<string, never>,
  handler: async () => {},
});

export const nightly = defineRecurring({
  name: "nightly-cleanup",
  job: nightlyCleanup,
  cron: "0 3 * * *",
  timeZone: "UTC",
  payload: {},
});

/** One worker: the mail job on its own queue, the charge on its own, the nightly entry scheduled once per tick across instances. */
export function buildWorker(driver: QueueDriver, mailer: Mailer) {
  return createWorker({
    driver,
    jobs: [mailer.job, chargeCard, nightlyCleanup],
    queues: { default: 2, mail: 4, external: 2 },
    recurring: [nightly],
  });
}
