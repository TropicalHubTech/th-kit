// In-process micro benchmarks of kit-mail: rendering a template through the layout (html and plain-text twin), and the mailer's
// enqueue and delivery paths on the in-memory queue with the fake provider. Only what the kit adds: no network, no real queue
// round trip. Prints one JSON object (the median of runs is taken by `bun run bench`).
import { createMemoryQueue } from "../../packages/kit-queue/src/index.ts";
import {
  createFakeMailProvider,
  defineMailTemplate,
  mailLayout,
} from "../../packages/kit-mail/src/index.ts";
import { createMailer } from "../../packages/kit-mail/src/queue.ts";
import { round } from "./lib.ts";

const time = (iterations: number, run: () => void): number => {
  for (let index = 0; index < Math.min(iterations, 10_000); index++) run();
  const started = performance.now();
  for (let index = 0; index < iterations; index++) run();
  return ((performance.now() - started) * 1000) / iterations;
};
const timeAsync = async (iterations: number, run: () => Promise<unknown>): Promise<number> => {
  for (let index = 0; index < Math.min(iterations, 5_000); index++) await run();
  const started = performance.now();
  for (let index = 0; index < iterations; index++) await run();
  return ((performance.now() - started) * 1000) / iterations;
};

// A typical transactional mail: heading, three paragraphs, a list of five items, a button, a code and a note.
const receipt = defineMailTemplate<{ name: string; link: string; items: string[] }>({
  key: "receipt",
  subject: ({ name }) => `Your receipt, ${name}`,
  requiredProps: ["name", "link", "items"],
  render: ({ name, link, items }) =>
    mailLayout({
      title: "Receipt",
      lang: "en",
      preheader: "Thanks for your order",
      brand: "Example",
      blocks: [
        { type: "heading", text: `Thanks, ${name}` },
        { type: "paragraph", text: "We received your order and it is being prepared." },
        { type: "list", items },
        { type: "paragraph", text: "You can follow every step from the page below." },
        { type: "button", label: "Open the order", url: link },
        { type: "code", value: "482913" },
        { type: "divider" },
        { type: "note", text: "If you did not place this order, ignore this message." },
      ],
    }),
});
const props = {
  name: "Ada <Lovelace>",
  link: "https://example.com/orders/1234?ref=mail",
  items: ["Notebook", "Pen", "Stapler", "Ruler", "Eraser"],
};
const sample = receipt.render(props);

const rendersMicros = time(100_000, () => void receipt.render(props));
const layoutOnlyMicros = time(100_000, () => {
  void mailLayout({
    title: "t",
    lang: "en",
    blocks: [
      { type: "heading", text: "Hello" },
      { type: "paragraph", text: "One paragraph." },
    ],
  });
});

const queue = createMemoryQueue();
const provider = createFakeMailProvider();
const mailer = createMailer({
  provider,
  from: "Example <noreply@example.com>",
  templates: [receipt],
});
let counter = 0;
const enqueueMicros = await timeAsync(100_000, () =>
  mailer.enqueue(queue.store, {
    template: "receipt",
    to: "ada@example.com",
    props,
    idempotencyKey: `bench:${counter++}`,
  }),
);
const deliverMicros = await timeAsync(100_000, () =>
  mailer.deliver({ template: "receipt", to: ["ada@example.com"], props }, `mail.send:${counter++}`),
);

console.log(
  JSON.stringify({
    renderMicros: round(rendersMicros, 2),
    layoutOnlyMicros: round(layoutOnlyMicros, 2),
    rendersPerSecond: Math.round(1_000_000 / rendersMicros),
    htmlBytes: sample.html.length,
    textBytes: sample.text.length,
    enqueueMicros: round(enqueueMicros, 2),
    enqueuesPerSecond: Math.round(1_000_000 / enqueueMicros),
    deliverMicros: round(deliverMicros, 2),
    deliversPerSecond: Math.round(1_000_000 / deliverMicros),
  }),
);
