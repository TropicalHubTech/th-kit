import type { Language } from "../../content/kits";

export const CHAT_COPY = {
  en: {
    alt: "A question arrives, its cost is reserved, a tool checks the stock and the answer goes out within the limit.",
    ask: "Do you still have the large clay jug?",
    stock: "12 in stock",
    answer: "Yes, we have 12. It can leave today.",
    limit: "Limit for the month",
    total: "$5.00",
    money: {
      used: "$3.10 used so far",
      held: "$0.04 reserved before the call",
      paid: "$0.01 paid, the rest returned",
    },
  },
  pt: {
    alt: "Chega uma pergunta, o custo é reservado, uma ferramenta confere o estoque e a resposta sai dentro do limite.",
    ask: "Vocês ainda têm a moringa grande?",
    stock: "12 em estoque",
    answer: "Sim, temos 12. Ela pode sair hoje.",
    limit: "Limite do mês",
    total: "US$ 5,00",
    money: {
      used: "US$ 3,10 usados até agora",
      held: "US$ 0,04 reservados antes da chamada",
      paid: "US$ 0,01 pago, o resto voltou",
    },
  },
} as const satisfies Record<Language, object>;
