import type { Language } from "../../content/kits";

export const RUN_COPY = {
  en: {
    idea: "You declare the feature. The kit does the rest.",
    alt: "Four receipts go through a queue. One worker stops and its job goes to another worker.",
    queue: "Queue",
    sent: "Sent",
    worker: "Worker",
    stopped: "Stopped",
    secondTry: "2 of 3",
    says: {
      rest: "Three workers, one job each.",
      enqueue: "A new receipt enters the queue.",
      handler: "A worker is free, so it takes the next one.",
      stop: "Worker 2 stops halfway.",
      retry: "Its reservation runs out. The job may try again.",
      take: "Another worker takes it.",
      done: "All four receipts are out.",
    },
  },
  pt: {
    idea: "Você declara a funcionalidade. O kit faz o resto.",
    alt: "Quatro recibos passam por uma fila. Um worker para e a tarefa dele vai para outro worker.",
    queue: "Fila",
    sent: "Enviados",
    worker: "Worker",
    stopped: "Parado",
    secondTry: "2 de 3",
    says: {
      rest: "Três workers, uma tarefa para cada um.",
      enqueue: "Um novo recibo entra na fila.",
      handler: "Um worker ficou livre e pega o próximo.",
      stop: "O worker 2 para no meio.",
      retry: "A reserva dele vence. A tarefa pode tentar de novo.",
      take: "Outro worker assume.",
      done: "Os quatro recibos saíram.",
    },
  },
} as const satisfies Record<Language, object>;
