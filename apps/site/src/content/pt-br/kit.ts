import type { KitContent, UiStrings } from "../types.ts";

export const kit: KitContent = {
  plain: {
    tagline: "Declare a funcionalidade. O kit entrega o resto.",
    summary:
      "O th-kit é um conjunto de bibliotecas, ou seja, partes de programa prontas para usar dentro do seu. Ele cuida do que quase todo sistema acaba precisando: entrar com senha ou código, mandar e-mail, rodar tarefas em segundo plano, atualizar a tela sozinha e usar IA com limite de gasto. A equipe descreve o que a funcionalidade dela tem de particular, e a parte repetida já vem escrita e testada. O código é aberto e de uso livre, sob a licença MIT.",
  },
  technical: {
    summary:
      "São pacotes independentes em Bun puro, instalados um a um: fila em Postgres, e-mail, login, IA com ferramentas, MCP, tempo real, fluxos de agentes e cliente do HubSpot. Você declara com funções define tipadas, e o que não muda entre duas funcionalidades fica dentro do pacote. Os núcleos não têm dependência de terceiros, os provedores têm fake e vários pacotes trazem suíte de conformidade para você conferir o seu próprio armazenamento ou driver.",
  },
  principles: [
    {
      title: "Uma funcionalidade é uma declaração",
      description: "O que não muda entre duas funcionalidades fica no kit, uma vez só.",
    },
    {
      title: "Núcleo sem framework e sem dependências",
      description: "Cada plataforma ganha um adaptador pequeno.",
    },
    {
      title: "Todo provedor tem um fake",
      description: "Você testa a sua funcionalidade sem chamar o serviço real.",
    },
    {
      title: "Feito para agentes de código",
      description:
        "Funções define tipadas, erros que dizem como corrigir, exemplos que rodam e documentação para IA gerada a partir do código.",
    },
    {
      title: "Desempenho com números",
      description: "Tamanho do pacote e latência são medidos em todo caminho crítico.",
    },
    {
      title: "Correção feita no kit",
      description:
        "O bug que um projeto consumidor encontra é corrigido aqui, com um teste que falha antes.",
    },
  ],
};

export const ui: UiStrings = {
  siteTitle: "th-kit",
  packages: "Pacotes",
  performance: "Desempenho",
  languageName: "Português",
  inEnglish: "em inglês",
  units: { bytes: "bytes", perSecond: "por segundo", millionPerSecond: "milhões por segundo" },
};
