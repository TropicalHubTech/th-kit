import { createChannelRegistry, defineChannel } from "@tropicalhubtech/kit-realtime";
import { defineChannelFormat } from "@tropicalhubtech/kit-realtime/protocol";

// Declaring a channel: its name format, the events it carries (typed) and who may listen. The hub is never edited.
export const orderFormat = defineChannelFormat<{ "order.shipped": { carrier: string } }>({
  kind: "order",
  prefix: "order:",
  key: "token",
  events: ["order.shipped"],
});

export const ORDER_TOKEN = "tok_0123456789abcdefghij";

export const channels = createChannelRegistry([
  defineChannel(orderFormat, { by: "token", exists: (key) => key === ORDER_TOKEN }),
]);
