import type { Language } from "../../content/kits";

export const LIVE_COPY = {
  en: {
    alt: "Three screens receive the same updates. The phone loses the connection, comes back and receives the two it missed.",
    screens: { desk: "Front desk", shop: "Workshop", phone: "Phone" },
    live: { on: "Live", off: "No connection", back: "2 missed, received" },
    news: { paid: "is paid", packed: "is packed", left: "is on its way" },
  },
  pt: {
    alt: "Três telas recebem as mesmas novidades. O celular perde a conexão, volta e recebe as duas que perdeu.",
    screens: { desk: "Balcão", shop: "Oficina", phone: "Celular" },
    live: { on: "Ao vivo", off: "Sem conexão", back: "2 perdidas, recebidas" },
    news: { paid: "foi pago", packed: "foi embalado", left: "está a caminho" },
  },
} as const satisfies Record<Language, object>;
