import type { KitContent, UiStrings } from "../types.ts";

export const kit: KitContent = {
  plain: {
    tagline: "Declare a funcionalidade. O kit entrega o resto.",
    summary:
      "O th-kit é um conjunto de bibliotecas, ou seja, partes de programa prontas para usar dentro do seu. Ele cuida do que quase todo sistema acaba precisando: entrar com senha ou código, mandar e-mail, rodar tarefas em segundo plano, atualizar a tela sozinha e usar IA com limite de gasto. A equipe descreve o que a funcionalidade dela tem de particular, e a parte repetida já vem escrita e testada. É de uso livre, sob a licença MIT.",
  },
  technical: {
    summary:
      "São pacotes separados em Bun puro, instalados um a um: fila em Postgres, e-mail, login, IA com ferramentas, MCP, tempo real, fluxos de agentes e cliente do HubSpot. Você declara com funções define tipadas, e o que não muda entre duas funcionalidades fica dentro do pacote. Os núcleos não têm dependência de terceiros, os provedores têm fake e vários pacotes trazem suíte de conformidade para você conferir o seu próprio armazenamento ou driver.",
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
      description:
        "O tamanho dos pacotes é medido, e a latência nos principais caminhos críticos também.",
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
  units: {
    bytes: "bytes",
    perSecond: "por segundo",
    millionPerSecond: "milhões por segundo",
    gzip: "gzip",
  },
  logoAlt: "Tropical Hub",
  homeTitle: "Bibliotecas da Tropical Hub para Bun",
  skipToContent: "Pular para o conteúdo",
  navigation: {
    label: "Navegação principal",
    packages: "Pacotes",
    agents: "Para agentes",
    measured: "Números",
    repository: "GitHub",
    switchLanguage: "Ler esta página em português",
    home: "Início do th-kit",
    menu: "Menu",
  },
  copy: {
    idle: "Copiar",
    done: "Copiado",
    failed: "O navegador bloqueou a cópia. O texto ficou selecionado: use Ctrl+C.",
    command: "Copiar o comando",
    code: "Copiar o código",
  },
  home: {
    exploreCta: "Conhecer os pacotes",
    skillsCaption: "Ensine o seu agente de código a usar o kit",
    packagesTitle: "Doze peças. Cada uma faz uma coisa.",
    packagesIntro: "Instale só o que precisa.",
    watchHint: "Cada objeto mostra, em movimento, o trabalho do pacote.",
    aboutTitle: "O que é o th-kit",
    plainVoice: "Em palavras simples",
    technicalVoice: "Para quem programa",
    principlesTitle: "Como ele é feito",
    agentsTitle: "Para o seu agente de código",
    agentsIntro:
      "Cada biblioteca traz um manual que ensina o agente a usá-la do jeito certo. Um comando instala os manuais e, rodado de novo, os atualiza.",
    agentsSkills: "Instalar os manuais no projeto",
    llms: "Índice curto para IA",
    llmsFull: "Documentação completa para IA",
    numbersTitle: "Medido, não prometido",
    numbersIntro: "Quanto o kit aguenta e quanto ele custa, com as condições de cada medida.",
    numbersCaveat:
      "Tudo foi medido numa única máquina, descrita abaixo, pelos testes do próprio repositório. Os números mostram a ordem de grandeza: na sua máquina e na sua rede, serão outros.",
    speed: {
      realtime: {
        unit: "avisos entregues por segundo",
        lead: (ratio) => `${ratio} vezes mais que mandar o aviso tela por tela, no mesmo servidor.`,
        condition: "Rajada de 500 avisos para 2.000 telas conectadas.",
        naiveLabel: "tela por tela",
      },
      queue: {
        unit: "tarefas por segundo com 16 processos trabalhando",
        condition:
          "Tarefas que não fazem nada, Postgres 17 na mesma máquina, 8 por vez em cada processo.",
        workers: (count) => (count === 1 ? "1 processo" : `${count} processos`),
      },
      workflow: {
        unit: "milissegundos até o primeiro passo andar",
        lead: (p99) => `Em 99 de cada 100 vezes, menos de ${p99} milissegundos.`,
        condition: "Pela fila em Postgres 17, do processo criado ao primeiro passo começar.",
      },
      auth: {
        unit: "milissegundo para reconhecer, a cada pedido, quem já entrou",
        lead: (p99) => `Em 99 de cada 100 vezes, menos de ${p99} milissegundo.`,
        condition:
          "Sessão guardada no Postgres 17, um pedido por vez, sem o tempo da sua busca de usuário.",
      },
      mcp: {
        unit: "chamadas por segundo de assistentes de IA",
        lead: (overhead) =>
          `Cada chamada usa ${overhead} mais processador que um servidor mínimo escrito à mão.`,
        condition:
          "Assistentes simulados na mesma máquina: 64 conexões, sem login, uma função que só devolve o que recebe.",
      },
      ai: {
        unit: "milionésimo de segundo: o custo do kit em cada passo com ferramenta",
        lead: (fullCall) =>
          `Uma resposta completa, com a conta do gasto, custa ${fullCall} milionésimos de segundo ao kit. O tempo que você espera é quase todo do modelo de IA.`,
        condition: "Modelo de IA simulado e gasto guardado na memória, para medir só o kit.",
      },
    },
    sizesTitle: "Leve",
    sizesStatement: (total, count) =>
      `Contando só a parte principal de cada um, os ${count} pacotes somam ${total} comprimidos.`,
    sizesNote:
      "Cada pacote tem um limite de tamanho, e a verificação do repositório falha se ele passar.",
    sizeOf: (size, budget) => `${size} de ${budget}`,
  },
  environment: {
    title: "Onde medimos",
    cpu: "Processador",
    threadsTerm: "Threads",
    memoryTerm: "Memória",
    runtimeTerm: "Bun",
    databaseTerm: "Postgres",
    methodTerm: "Método",
    threads: (count) => `${count}`,
    ram: (gigabytes) => `${gigabytes} GB`,
    repeats: (count) => `mediana de ${count} execuções`,
  },
  package: {
    back: "Todos os pacotes",
    summary: "Em resumo",
    scenario: "Um dia comum",
    withoutIt: "Sem ele",
    capabilities: "O que ele faz",
    technicalNote: "Nota técnica",
    howItWorks: "Como funciona por dentro",
    avoidWhen: "Quando não usar",
    example: "Um exemplo real",
    viewSource: "Ver o arquivo no GitHub",
    performanceIntro:
      "Medidas do repositório, com as condições ao lado. Os números valem para a máquina descrita, não para a sua.",
    noPerformance:
      "O repositório não publica medidas de tempo para este pacote. O tamanho dele está logo abaixo.",
    sizes: "Tamanho",
    sizesIntro:
      "Comprimido com gzip, por ponto de entrada, ao lado do limite que a verificação impõe.",
    notAnImport: "não é importado: roda à parte",
    notMeasured: "sem limite de tamanho conferido",
    budget: (budget) => `limite de ${budget}`,
    conformance: "Suítes de conformidade",
    conformanceIntro:
      "Rode estas suítes contra o seu próprio armazenamento, driver, cliente ou canais para conferir que eles seguem as regras do kit.",
    connections: "Conexões",
    uses: "Usa",
    usedBy: "É usado por",
    standalone: "Funciona sozinho: não depende de outro pacote do kit, e nenhum depende dele.",
    changelog: (version) => `Novidades da versão ${version}`,
    readme: "Documentação completa",
    readmeOpen: "Abrir o README",
    spec: "Ficha técnica",
    install: "Instalar",
    version: "Versão",
    license: "Licença",
    entryPoints: "Pontos de entrada",
    links: "Links",
    onThisPage: "Nesta página",
    previous: "Anterior",
    next: "Próximo",
  },
  links: {
    npm: "Pacote no npm",
    github: "Código no GitHub",
    llms: "llms.txt do pacote",
    skill: "Manual do agente",
    changelog: "Histórico de versões",
  },
  footer: {
    madeBy: "Um projeto da Tropical Hub, feito no Brasil.",
    license: (license) => `Uso livre sob a licença ${license}.`,
    brand: "O nome, o logo e a marca Tropical Hub não fazem parte da licença.",
  },
};
