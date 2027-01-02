// One entry per published package. Every claim comes from the README of that package.
export type Language = "en" | "pt";

export interface KitText {
  /** What it is, in one line. */
  line: string;
  about: string;
  /** What the kit takes care of, one plain sentence each. */
  care: readonly string[];
}

export interface Kit {
  slug: string;
  group: GroupId;
  /** The command to copy, when it is more than `bun add` of the package itself. */
  install?: string;
  text: Record<Language, KitText>;
}

export type GroupId = "background" | "live" | "people" | "forms" | "ai" | "connect";

export const GROUPS: readonly { id: GroupId; name: Record<Language, string> }[] = [
  {
    id: "background",
    name: { en: "Run work in the background", pt: "Rodar tarefas em segundo plano" },
  },
  { id: "live", name: { en: "Keep screens live", pt: "Manter a tela ao vivo" } },
  { id: "people", name: { en: "Know who is who", pt: "Saber quem é quem" } },
  { id: "forms", name: { en: "Receive what people send", pt: "Receber o que as pessoas enviam" } },
  { id: "ai", name: { en: "Build with AI", pt: "Construir com IA" } },
  { id: "connect", name: { en: "Connect other tools", pt: "Conectar outras ferramentas" } },
];

export const KITS: readonly Kit[] = [
  {
    slug: "kit-queue",
    group: "background",
    text: {
      en: {
        line: "Background jobs on Postgres.",
        about:
          "Declare a job, start a worker. If the worker dies, its lease runs out and a job with attempts left goes to another one.",
        care: [
          "Two workers never claim the same job at the same time.",
          "Each queue has its own pool, so a slow API does not stop the rest.",
          "Recurring jobs run without duplicates, even with several instances scheduling them.",
          "A job is never repeated on its own unless you allow more attempts.",
        ],
      },
      pt: {
        line: "Tarefas em segundo plano no Postgres.",
        about:
          "Declare uma tarefa e inicie um worker. Se ele morrer, a reserva vence e a tarefa com tentativas restantes vai para outro.",
        care: [
          "Dois workers nunca reservam a mesma tarefa ao mesmo tempo.",
          "Cada fila tem seu próprio pool, então uma API lenta não para o resto.",
          "Tarefas recorrentes rodam sem duplicar, mesmo com várias instâncias agendando.",
          "Uma tarefa nunca se repete sozinha, a menos que você permita mais tentativas.",
        ],
      },
    },
  },
  {
    slug: "kit-workflow",
    group: "background",
    install: "bun add @tropicalhub/kit-workflow @tropicalhub/kit-ai",
    text: {
      en: {
        line: "AI agents in stages, with people approving.",
        about:
          "Declare the stages in a fixed order. The run stops where a person must decide, and continues from its log after a restart.",
        care: [
          "The code decides the next stage. No model picks or reorders one.",
          "An action only runs after its approval, checked twice.",
          "A person sees a clear request: a preview, a choice or a critical action.",
          "Money has a limit per run and per stage.",
        ],
      },
      pt: {
        line: "Agentes de IA em etapas, com pessoas aprovando.",
        about:
          "Declare as etapas em uma ordem fixa. A execução para onde uma pessoa precisa decidir e continua do registro depois de um reinício.",
        care: [
          "O código decide a próxima etapa. Nenhum modelo escolhe ou muda a ordem.",
          "Uma ação só roda depois da aprovação, conferida duas vezes.",
          "A pessoa vê um pedido claro: uma prévia, uma escolha ou uma ação crítica.",
          "O gasto tem limite por execução e por etapa.",
        ],
      },
    },
  },
  {
    slug: "kit-mail",
    group: "background",
    install: "bun add @tropicalhub/kit-mail @tropicalhub/kit-queue",
    text: {
      en: {
        line: "E-mail with typed templates and a queue.",
        about:
          "Declare a template, choose a provider and send through the queue. HTML and plain text come from the same blocks.",
        care: [
          "A mail with missing data is refused before it is queued.",
          "Retries carry the same idempotency key, so the provider can refuse a second copy.",
          "Login codes and reset links are wiped once the e-mail is sent or has died.",
          "Unsubscribe links and the suppression list are included.",
        ],
      },
      pt: {
        line: "E-mail com modelos tipados e fila.",
        about:
          "Declare um modelo, escolha um provedor e envie pela fila. O HTML e o texto puro saem dos mesmos blocos.",
        care: [
          "Um e-mail com dado faltando é recusado antes de entrar na fila.",
          "As novas tentativas levam a mesma chave, e o provedor pode recusar uma segunda cópia.",
          "Códigos de login e links de redefinição são apagados depois do envio ou da falha final.",
          "Link de descadastro e lista de bloqueio já vêm incluídos.",
        ],
      },
    },
  },
  {
    slug: "kit-realtime",
    group: "live",
    text: {
      en: {
        line: "Live channels over WebSocket.",
        about:
          "Declare a channel and everyone subscribed gets the event. Whoever loses the connection comes back and receives only what they missed.",
        care: [
          "After a drop, the browser says where it stopped and continues from there.",
          "Events can go through an outbox, inside your own transaction.",
          "Whoever may not listen gets the same answer as for a channel that does not exist.",
        ],
      },
      pt: {
        line: "Canais ao vivo por WebSocket.",
        about:
          "Declare um canal e todos os inscritos recebem o evento. Quem perde a conexão volta e recebe só o que perdeu.",
        care: [
          "Depois de uma queda, o navegador diz onde parou e continua dali.",
          "Os eventos podem passar por uma outbox, dentro da sua própria transação.",
          "Quem não pode ouvir recebe a mesma resposta de um canal que não existe.",
        ],
      },
    },
  },
  {
    slug: "kit-realtime-client",
    group: "live",
    text: {
      en: {
        line: "The browser side of the live channel.",
        about:
          "One socket per page, for as many subscriptions as you need. It works in the browser, on a phone or in Bun, with no framework.",
        care: [
          "It reconnects on its own, waiting a little longer each time.",
          "While the socket is down, your own function keeps the screen fresh.",
          "Repeated events are dropped before they reach your code.",
        ],
      },
      pt: {
        line: "O lado do navegador no canal ao vivo.",
        about:
          "Um socket por página, para quantas inscrições você precisar. Funciona no navegador, no celular ou no Bun, sem framework.",
        care: [
          "Ele reconecta sozinho, esperando um pouco mais a cada vez.",
          "Enquanto o socket está fora, uma função sua mantém a tela atualizada.",
          "Eventos repetidos são descartados antes de chegar ao seu código.",
        ],
      },
    },
  },
  {
    slug: "kit-react",
    group: "live",
    install:
      "bun add @tropicalhub/kit-react @tropicalhub/kit-realtime-client @tropicalhub/kit-realtime",
    text: {
      en: {
        line: "Realtime for React in one provider and one hook.",
        about:
          "Your component subscribes when it appears and leaves when it goes. Each event arrives with its own type.",
        care: [
          "A new render never subscribes again.",
          "Nothing is listened to until the person is known.",
          "It renders on the server without a mismatch.",
        ],
      },
      pt: {
        line: "Tempo real no React com um provider e um hook.",
        about:
          "O componente se inscreve quando aparece e sai quando some. Cada evento chega com o próprio tipo.",
        care: [
          "Uma nova renderização nunca refaz a inscrição.",
          "Nada é ouvido até a pessoa ser conhecida.",
          "Renderiza no servidor sem divergência.",
        ],
      },
    },
  },
  {
    slug: "kit-auth",
    group: "people",
    text: {
      en: {
        line: "Login, sessions and request limits.",
        about:
          "Sign in by one-time code or password, on top of the users table you already have. Sessions can be revoked.",
        care: [
          "A code works once, even when it arrives twice at the same moment.",
          "The sign-in screen never tells strangers who has an account.",
          "Single sign-on over SAML with Microsoft, Google, Okta or ADFS.",
          "It is also an OAuth server for AI assistants that act for a person.",
        ],
      },
      pt: {
        line: "Login, sessões e limite de pedidos.",
        about:
          "Entrada por código de uso único ou senha, sobre a tabela de usuários que você já tem. As sessões podem ser encerradas.",
        care: [
          "Um código vale uma vez, mesmo quando chega duas vezes no mesmo instante.",
          "A tela de entrada nunca conta a estranhos quem tem conta.",
          "Login único por SAML com Microsoft, Google, Okta ou ADFS.",
          "Também é servidor OAuth para assistentes de IA que agem por uma pessoa.",
        ],
      },
    },
  },
  {
    slug: "kit-access",
    group: "people",
    text: {
      en: {
        line: "Permissions in code, roles on a screen.",
        about:
          "Your code asks for a permission, never for a role. A role can hold everywhere or only for one client or project.",
        care: [
          "A misspelled permission does not compile.",
          "Nobody can give a permission they do not hold.",
          "There is always one active owner, even when two leave at once.",
          "Every change is kept in the history.",
        ],
      },
      pt: {
        line: "Permissões no código, papéis na tela.",
        about:
          "O código pede uma permissão, nunca um papel. Um papel pode valer em tudo ou só para um cliente ou projeto.",
        care: [
          "Uma permissão escrita errada não compila.",
          "Ninguém concede uma permissão que não tem.",
          "Sempre existe um dono ativo, mesmo quando dois saem ao mesmo tempo.",
          "Toda mudança fica no histórico.",
        ],
      },
    },
  },
  {
    slug: "kit-audit",
    group: "people",
    text: {
      en: {
        line: "What people did, as a timeline anyone can read.",
        about:
          "It records what happened on the screen and what the server answered, in short sentences and in order.",
        care: [
          "Tokens, passwords and the contents of requests never enter the record.",
          "What is still waiting goes out when the page closes.",
          "If something was lost, the timeline says so.",
          "An error in the audit never reaches the screen.",
        ],
      },
      pt: {
        line: "O que as pessoas fizeram, em uma linha do tempo clara.",
        about:
          "Registra o que aconteceu na tela e o que o servidor respondeu, em frases curtas e na ordem.",
        care: [
          "Tokens, senhas e o conteúdo dos pedidos nunca entram no registro.",
          "O que ainda espera é enviado quando a página fecha.",
          "Se algo se perdeu, a linha do tempo avisa.",
          "Um erro na auditoria nunca chega à tela.",
        ],
      },
    },
  },
  {
    slug: "kit-drafts",
    group: "forms",
    text: {
      en: {
        line: "Nothing a person types is lost.",
        about:
          "Every form keeps its draft in the browser and in the account. The connection can drop and the tab can close.",
        care: [
          "The draft follows the person to another device.",
          "A send without connection waits, survives a reload and goes once.",
          "If somebody else changed the record, the person chooses field by field.",
          "Fields you mark as secret are never kept.",
        ],
      },
      pt: {
        line: "Nada do que a pessoa digita se perde.",
        about:
          "Todo formulário guarda o rascunho no navegador e na conta. A conexão pode cair e a aba pode fechar.",
        care: [
          "O rascunho acompanha a pessoa em outro aparelho.",
          "Um envio sem conexão espera, sobrevive a um recarregamento e vai uma vez só.",
          "Se outra pessoa mudou o registro, a escolha é feita campo por campo.",
          "Campos que você marca como segredo nunca são guardados.",
        ],
      },
    },
  },
  {
    slug: "kit-acceptance",
    group: "forms",
    install: "bun add @tropicalhub/kit-acceptance @tropicalhub/kit-hubspot",
    text: {
      en: {
        line: "A review page the client accepts with one click.",
        about:
          "Each delivery or demand, from a ticket, email, call, Slack or task, is one package with steps, a before-and-after comparison and evidence. The answer is recorded as accepted or changes requested.",
        care: [
          "The package shape, origin, dynamic sections and safe links are checked before the page exists.",
          "Business rules, impact numbers, dry-run diffs, screenshots and custom blocks share one format.",
          "Every answer is kept, and an approval holds only for the version it was given to.",
          "A fake store and a conformance suite keep every destination honest.",
        ],
      },
      pt: {
        line: "Uma página de conferência que o cliente aceita com um clique.",
        about:
          "Cada entrega ou demanda, vinda de ticket, e-mail, call, Slack ou tarefa, é um pacote com passos, comparativo antes x depois e evidências. A resposta fica registrada como aceita ou com ajustes pedidos.",
        care: [
          "O formato do pacote, a origem, as seções dinâmicas e os links seguros são conferidos antes da página existir.",
          "Regras de negócio, números de impacto, diffs de dry-run, imagens e blocos próprios dividem o mesmo formato.",
          "Toda resposta fica guardada, e a aprovação só vale para a versão em que foi dada.",
          "Um armazenamento falso e uma suíte de conformidade mantêm cada destino correto.",
        ],
      },
    },
  },
  {
    slug: "kit-upload",
    group: "forms",
    text: {
      en: {
        line: "Uploads that go on from where they stopped.",
        about:
          "One declaration says who may send what. The file arrives whole, to a folder or to S3, through a bad connection or a restart.",
        care: [
          "Only what did not arrive is sent again.",
          "The type of a file comes from its bytes, not from its name.",
          "Files of any size go through without staying in memory.",
          "Progress, pause, resume and retry are ready for your screen.",
          "Photos and logos can come out treated: whole, centered and with no odd border.",
        ],
      },
      pt: {
        line: "Envio de arquivos que continua de onde parou.",
        about:
          "Uma declaração diz quem pode enviar o quê. O arquivo chega inteiro, a uma pasta ou ao S3, mesmo com conexão ruim ou reinício.",
        care: [
          "Só o que não chegou é enviado de novo.",
          "O tipo do arquivo vem dos bytes, não do nome.",
          "Arquivos de qualquer tamanho passam sem ficar na memória.",
          "Progresso, pausa, retomada e nova tentativa prontos para a sua tela.",
          "Fotos e logos podem sair tratadas: inteiras, no centro e sem borda estranha.",
        ],
      },
    },
  },
  {
    slug: "kit-ai",
    group: "ai",
    text: {
      en: {
        line: "Assistants with tools and a spending limit.",
        about:
          "Declare the persona, the tools, the shape of the answer and the limits. The kit runs the conversation with the model.",
        care: [
          "Every paid call is reserved before it is made, so the limit holds.",
          "What a user writes is treated as data, never as instructions.",
          "The answer is checked before it reaches anyone.",
          "A fake model lets you test without paying.",
        ],
      },
      pt: {
        line: "Assistentes com ferramentas e limite de gasto.",
        about:
          "Declare a persona, as ferramentas, o formato da resposta e os limites. O kit conduz a conversa com o modelo.",
        care: [
          "Cada chamada paga é reservada antes de acontecer, então o limite vale.",
          "O que o usuário escreve é tratado como dado, nunca como instrução.",
          "A resposta é conferida antes de chegar a alguém.",
          "Um modelo falso permite testar sem pagar.",
        ],
      },
    },
  },
  {
    slug: "kit-tools",
    group: "ai",
    text: {
      en: {
        line: "Declare a tool once, use it everywhere.",
        about:
          "The same tool serves your assistant and your MCP server, with the same rules on both sides.",
        care: [
          "Permission, input and output are checked in one place.",
          "With a closed output schema, a field you did not declare never gets out.",
          "An incomplete tool fails when the app starts, with the fix in the message.",
        ],
      },
      pt: {
        line: "Declare uma ferramenta uma vez, use em todo lugar.",
        about:
          "A mesma ferramenta atende o seu assistente e o seu servidor MCP, com as mesmas regras dos dois lados.",
        care: [
          "Permissão, entrada e saída são conferidas em um lugar só.",
          "Com o esquema de saída fechado, um campo que você não declarou nunca sai.",
          "Uma ferramenta incompleta falha quando o app inicia, com a correção na mensagem.",
        ],
      },
    },
  },
  {
    slug: "kit-chat",
    group: "ai",
    install: "bun add @tropicalhub/kit-chat @tropicalhub/kit-ai",
    text: {
      en: {
        line: "Conversations with history, approvals and streaming.",
        about:
          "Keep each person's turns in memory or Postgres, pause sensitive tools for approval and stream the answer over SSE or AG-UI.",
        care: [
          "Another person's conversation does not exist, and a retried message is answered once.",
          "A tool that waits for approval keeps the pending pause and resumes without paying again.",
          "The browser client and React hooks carry no visual design of their own.",
        ],
      },
      pt: {
        line: "Conversas com histórico, aprovações e streaming.",
        about:
          "Guarde os turnos de cada pessoa em memória ou Postgres, pause ferramentas sensíveis para aprovação e transmita a resposta por SSE ou AG-UI.",
        care: [
          "A conversa de outra pessoa não existe, e a mensagem repetida é respondida uma vez.",
          "Uma ferramenta que espera aprovação guarda a pausa e retoma sem pagar de novo.",
          "O cliente do navegador e os hooks React não trazem visual próprio.",
        ],
      },
    },
  },
  {
    slug: "kit-rag",
    group: "ai",
    install: "bun add @tropicalhub/kit-rag @tropicalhub/kit-tools",
    text: {
      en: {
        line: "Knowledge base with embeddings and similarity search.",
        about:
          "Chunk documents, embed in batches with a cache, store vectors in Postgres and search inside a scope with a ready similarity_search tool.",
        care: [
          "Search never crosses the tenant scope chosen by the application.",
          "Plain Postgres stores vectors without needing an extension.",
          "The web route, headless client and React/Next.js hooks ship with it.",
        ],
      },
      pt: {
        line: "Base de conhecimento com embeddings e busca por similaridade.",
        about:
          "Divida documentos em pedaços, gere embeddings em lote com cache, guarde vetores no Postgres e busque dentro de um escopo com a ferramenta similarity_search.",
        care: [
          "A busca nunca cruza o escopo do cliente escolhido pela aplicação.",
          "O Postgres comum guarda vetores sem precisar de extensão.",
          "A rota web, o cliente headless e os hooks React/Next.js vêm junto.",
        ],
      },
    },
  },
  {
    slug: "kit-media",
    group: "ai",
    install: "bun add @tropicalhub/kit-media",
    text: {
      en: {
        line: "Images, speech and transcripts behind one provider.",
        about:
          "Generate or edit images, turn text into speech and transcribe audio with one contract, and save the bytes through kit-upload.",
        care: [
          "The OpenAI-dialect provider and a deterministic fake share the same interface.",
          "Empty input and missing models fail before the network call.",
          "Generated media stores in any kit-upload file store.",
          "The web route, headless client and React/Next.js hooks ship with it.",
        ],
      },
      pt: {
        line: "Imagens, fala e transcrições atrás de um só provedor.",
        about:
          "Gere ou edite imagens, transforme texto em fala e transcreva áudio com um único contrato, salvando os bytes pelo kit-upload.",
        care: [
          "O provedor OpenAI-dialect e o fake determinístico usam a mesma interface.",
          "Entrada vazia e modelo ausente falham antes da chamada de rede.",
          "A mídia gerada entra em qualquer file store do kit-upload.",
          "A rota web, o cliente headless e os hooks React/Next.js vêm junto.",
        ],
      },
    },
  },
  {
    slug: "kit-mcp",
    group: "ai",
    install: "bun add @tropicalhub/kit-mcp @tropicalhub/kit-tools",
    text: {
      en: {
        line: "An MCP server from your tools, and a client for remote MCP servers.",
        about:
          "Expose your assistant's tools to other AI clients on plain Bun.serve, or consume a remote MCP server as tools.",
        care: [
          "A tool the caller may not see answers as if it did not exist.",
          "The client negotiates current and earlier revisions, caches tools and keeps auth in a headers hook.",
          "Limits for size, time and calls per minute are built in.",
        ],
      },
      pt: {
        line: "Um servidor MCP com as ferramentas que você já tem e um cliente para MCPs remotos.",
        about:
          "Entregue as ferramentas do seu assistente a outros clientes de IA com Bun.serve puro, ou consuma um servidor MCP remoto como ferramentas.",
        care: [
          "Uma ferramenta que a pessoa não pode ver responde como se não existisse.",
          "O cliente negocia revisões atuais e anteriores, guarda as ferramentas em cache e deixa a autenticação num hook de cabeçalhos.",
          "Limites de tamanho, tempo e chamadas por minuto já vêm incluídos.",
        ],
      },
    },
  },
  {
    slug: "kit-eval",
    group: "ai",
    install: "bun add @tropicalhub/kit-eval @tropicalhub/kit-workflow @tropicalhub/kit-ai",
    text: {
      en: {
        line: "Find out if a change made your agent better.",
        about:
          "Cases come from real runs. The kit repeats one step with the same context, grades it and compares before and after.",
        care: [
          "Some cases stay hidden from the search, so the result can be trusted.",
          "It proposes a change only when the hidden cases do not get worse.",
          "It never applies a change by itself.",
        ],
      },
      pt: {
        line: "Descubra se uma mudança melhorou o seu agente.",
        about:
          "Os casos vêm de execuções reais. O kit repete uma etapa com o mesmo contexto, avalia e compara o antes e o depois.",
        care: [
          "Alguns casos ficam escondidos da busca, para o resultado ser confiável.",
          "Só propõe uma mudança quando os casos escondidos não pioram.",
          "Nunca aplica uma mudança sozinho.",
        ],
      },
    },
  },
  {
    slug: "skills",
    group: "ai",
    install: "bunx @tropicalhub/skills install",
    text: {
      en: {
        line: "Teaches your coding agent to use the kits.",
        about:
          "Each package carries its own guide for AI agents. One command puts those guides in your project.",
        care: [
          "The guide always matches the version you installed.",
          "Your own files with the same name are never overwritten.",
          "Guides of a package you removed are removed too.",
        ],
      },
      pt: {
        line: "Ensina o seu agente de código a usar os kits.",
        about:
          "Cada pacote traz o próprio guia para agentes de IA. Um comando coloca esses guias no seu projeto.",
        care: [
          "O guia sempre corresponde à versão instalada.",
          "Seus arquivos com o mesmo nome nunca são substituídos.",
          "Os guias de um pacote removido saem junto com ele.",
        ],
      },
    },
  },
  {
    slug: "kit-hubspot",
    group: "connect",
    text: {
      en: {
        line: "HubSpot for server code.",
        about:
          "Contacts, deals, tickets and conversations through one typed client, with errors your code can act on.",
        care: [
          "A write that may have happened is never repeated blindly.",
          "A search HubSpot would refuse is stopped before it is sent.",
          "A command finds the API paths about to lose support.",
          "A fake portal in memory lets you test without an account.",
        ],
      },
      pt: {
        line: "HubSpot para o código do servidor.",
        about:
          "Contatos, negócios, tickets e conversas em um cliente tipado, com erros que o seu código sabe tratar.",
        care: [
          "Uma escrita que talvez tenha acontecido nunca é repetida às cegas.",
          "Uma busca que o HubSpot recusaria para antes de ser enviada.",
          "Um comando encontra os caminhos da API prestes a perder suporte.",
          "Um portal falso em memória permite testar sem uma conta.",
        ],
      },
    },
  },
  {
    slug: "kit-slack",
    group: "connect",
    text: {
      en: {
        line: "Slack for server code, in a person's name.",
        about:
          "Each person connects their own account and chooses what is heard. By default, nothing is.",
        care: [
          "Nobody receives a private conversation they are not in.",
          "When in doubt about who may see a message, it goes to nobody.",
          "If messages may have been missed, your code is told.",
          "A fake Slack lets you test without a workspace.",
        ],
      },
      pt: {
        line: "Slack para o código do servidor, em nome da pessoa.",
        about: "Cada pessoa conecta a própria conta e escolhe o que é ouvido. No padrão, nada é.",
        care: [
          "Ninguém recebe uma conversa privada da qual não participa.",
          "Na dúvida sobre quem pode ver uma mensagem, ela não vai para ninguém.",
          "Se alguma mensagem pode ter se perdido, o seu código é avisado.",
          "Um Slack falso permite testar sem um workspace.",
        ],
      },
    },
  },
];
