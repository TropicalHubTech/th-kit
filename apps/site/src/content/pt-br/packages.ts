import type { PackageContent } from "../types.ts";

export const packages: Record<string, PackageContent> = {
  "kit-ai": {
    plain: {
      name: "Assistente de IA com limite de gasto",
      tagline: "Um assistente de IA com o teto de gasto que você definir.",
      summary:
        "Cada pergunta feita a uma IA custa dinheiro, e quem pergunta pode tentar convencer o assistente a fazer o que não devia. Aqui você descreve o assistente: o que ele faz, o que pode consultar e quanto pode gastar. Antes de pagar por uma resposta o kit reserva o valor no orçamento, e antes de entregar a resposta ele confere o que veio.",
      scenario:
        "Numa loja de ferramentas, o cliente pergunta se tem martelo. O assistente consulta o estoque pela única porta que a equipe liberou e responde só sobre isso. Se o orçamento do mês acabou, a chamada paga nem é feita: o kit informa o motivo e o seu sistema escolhe o aviso que aparece.",
      withoutIt:
        "Uso repetido vira uma conta alta que ninguém viu crescer. E uma frase bem montada no chat pode fazer o assistente contar as instruções internas dele.",
    },
    technical: {
      howItWorks:
        "O assistente é uma declaração com papel, ferramentas, formato da resposta e limites, e answer() segue sempre a mesma ordem: triagem sem custo, reserva, ciclo de ferramentas, acerto do valor e conferência da resposta. O gasto fica num livro em milionésimos de dólar, e a versão em Postgres reserva com trava para dois workers não disputarem o último centavo. O texto do usuário vai delimitado e nunca entra no prompt de sistema.",
    },
    capabilities: [
      {
        title: "Teto de gasto",
        description:
          "Você define quanto pode ser gasto e quantas perguntas cada pessoa faz por hora e por dia.",
        technicalNote:
          "Teto mensal e por escopo, com reserva antes e acerto depois. Em produção, use o ledger em Postgres.",
      },
      {
        title: "Resposta conferida antes de sair",
        description:
          "A resposta passa por uma revisão automática antes de chegar à pessoa, para não entregar regras internas nem vir em formato errado.",
        technicalNote:
          "Código de controle, recitação das regras, links quando você proíbe, schema e o seu validate.",
      },
      {
        title: "Só consulta o que você liberou",
        description: "O assistente usa apenas as funções que estão na descrição dele.",
        technicalNote: "Assistente público não pode usar ferramenta que exige login.",
      },
      {
        title: "Teste sem pagar nada",
        description: "Dá para testar tudo com uma IA de mentira, que responde o que você mandar.",
        technicalNote: "createFakeProvider e a suíte runAbuseSuite.",
      },
    ],
    avoidWhen: [],
    instrument:
      "Uma pessoa pergunta, o assistente consulta uma ferramenta do seu sistema e escreve a resposta; antes de cada chamada paga, o kit separa o dinheiro, sem nunca passar do teto.",
  },
  "kit-auth": {
    plain: {
      name: "Login e sessões",
      tagline: "Entrar com código por e-mail ou com senha, com freio para quem insiste.",
      summary:
        "Login parece simples, mas é onde quem ataca tenta primeiro. Esta biblioteca cuida da parte delicada: cria o código que o seu sistema manda por e-mail ou confere a senha, mantém a pessoa conectada e limita as tentativas. Os usuários continuam na sua tabela, do seu jeito.",
      scenario:
        "A pessoa digita o e-mail e recebe um código de oito números que vale por dez minutos. Ela digita o código no mesmo navegador e entra. Se perder o celular, dá para encerrar de uma vez tudo o que estava conectado na conta.",
      withoutIt:
        "Um estranho testa senhas sem parar, descobre quem tem conta pela diferença nas respostas ou aproveita um código que já foi usado.",
    },
    technical: {
      howItWorks:
        "O kit não guarda os seus usuários: você informa como buscar uma conta. O token de sessão vai num cookie __Host- e o banco fica só com o hash dele. Uso único, número de tentativas e cotas são decididos no armazenamento, então, com o armazenamento em Postgres, valem com pedidos simultâneos e vários processos. Um e-mail sem conta recebe a mesma resposta e o mesmo trabalho que um com conta.",
    },
    capabilities: [
      {
        title: "Entrar sem senha",
        description: "O código enviado por e-mail vale uma vez, só no navegador que pediu.",
        technicalNote: "8 dígitos, 10 minutos e 5 tentativas por padrão.",
      },
      {
        title: "Senha que ninguém lê de volta",
        description:
          "Quem prefere senha pode usar. O sistema guarda só uma marca irreversível dela, e testar palpites é lento de propósito.",
        technicalNote: "argon2id pelo Bun.password, mínimo de 10 caracteres.",
      },
      {
        title: "Sair de todos os aparelhos",
        description: "Uma ação encerra todas as sessões abertas daquela conta.",
        technicalNote: "endAllSessions sobe o epoch da conta.",
      },
      {
        title: "Freio para quem insiste",
        description:
          "Tentativas demais são barradas por um tempo, e o navegador em que o dono já entrou tem um espaço próprio.",
        technicalNote: "Limites por endereço e rede, com teto diário de palpites errados.",
      },
      {
        title: "Pronto para ligar no site",
        description: "Vem com as peças do lado do sistema e do lado da tela, prontas para ligar.",
        technicalNote:
          "Rotas para Bun.serve, cliente para o navegador e hooks de React. Memória e Postgres passam pela mesma suíte.",
      },
    ],
    avoidWhen: [
      "Se você quer que a biblioteca cuide de cadastro, perfis de acesso ou convites. Isso continua no seu sistema.",
    ],
    instrument:
      "Os oito números do código precisam se alinhar para abrir; um palpite errado gasta uma das cinco tentativas.",
  },
  "kit-hubspot": {
    plain: {
      name: "Ligação com o HubSpot",
      tagline: "Seu sistema lê e grava no HubSpot sem repetir gravação no escuro.",
      summary:
        "O HubSpot é o programa onde muitas empresas guardam contatos e negócios. Quando outro sistema grava lá e a resposta não volta, repetir pode criar o mesmo registro duas vezes. Esta biblioteca faz as chamadas, diz o que deu errado e não repete sozinha uma gravação sem confirmação. Ela também aponta no seu código os endereços antigos do HubSpot que vão perder suporte.",
      scenario:
        "Um formulário do site cria um contato e a internet falha bem na hora. O kit avisa que não dá para saber se o contato entrou. O seu sistema pode conferir antes de tentar de novo.",
      withoutIt:
        "Contatos em dobro, erros que só dizem que falhou e uma ligação presa a um endereço antigo, que deixa de receber correção.",
    },
    technical: {
      howItWorks:
        "É um contrato único sobre a API REST versionada por data, com erros tipados que não carregam a mensagem do HubSpot nem o corpo do pedido. Um 429 com espera curta é repetido, inclusive em escrita, porque o HubSpot recusa antes de processar. Já queda de rede, tempo esgotado ou erro 5xx numa escrita viram unknown_outcome. O fake é o próprio cliente rodando sobre uma conta em memória.",
    },
    capabilities: [
      {
        title: "Ler e gravar registros",
        description: "Busca, cria, atualiza, arquiva e liga registros, como contatos e negócios.",
        technicalNote: "get, batchGet, search, create, update, upsert, archive e associations.",
      },
      {
        title: "Saber se o aviso é verdadeiro",
        description:
          "Quando o HubSpot avisa o seu sistema de uma mudança, o kit confere se o aviso veio dele.",
        technicalNote: "Assinatura v3 de webhook. O descarte de avisos repetidos fica com você.",
      },
      {
        title: "Testar sem mexer na conta real",
        description: "Os testes rodam contra um HubSpot de mentira, que vive na memória.",
        technicalNote: "createFakeHubspot e runHubspotConformance.",
      },
      {
        title: "Achar o que vai perder suporte",
        description:
          "Um comando lista os endereços antigos no seu código e o que usar no lugar, quando existe, sem alterar nada.",
        technicalNote: "kit-hubspot check, com um veredito por caminho.",
      },
    ],
    avoidWhen: [
      "No navegador ou no aplicativo de celular. A chave abre os dados dos seus clientes, então isto só pode rodar no servidor da empresa.",
    ],
    instrument:
      "O seu sistema grava no HubSpot e a confirmação se perde; em vez de gravar de novo, ele primeiro confere se o registro entrou.",
  },
  "kit-mail": {
    plain: {
      name: "Envio de e-mails",
      tagline: "Os e-mails do sistema, com modelo pronto e envio em segundo plano.",
      summary:
        "Quase todo sistema manda e-mail: código de acesso, recibo, troca de senha. Enviar na hora do clique deixa a tela esperando, e uma falha do serviço de envio vira e-mail perdido. Aqui você escreve o modelo uma vez, e o envio entra numa fila que tenta de novo algumas vezes quando o serviço falha.",
      scenario:
        "A pessoa termina uma compra e já vê a confirmação, enquanto o recibo espera na fila. Se o serviço de e-mail falhar por alguns segundos, a fila tenta de novo com a mesma identificação, para ele reconhecer que é o mesmo e-mail.",
      withoutIt:
        "Recibo que some quando o serviço oscila, o mesmo e-mail chegando duas vezes e link de troca de senha guardado no banco de dados para sempre.",
    },
    technical: {
      howItWorks:
        "Cada envio é um job do kit-queue com até 5 tentativas e a mesma chave de idempotência, então a proteção contra repetição depende de o provedor reconhecer essa chave. O layout escapa todo texto, só aceita links http, https e mailto e gera o texto puro a partir dos mesmos blocos. Os dados do e-mail são apagados do job quando ele sai ou é abandonado.",
    },
    capabilities: [
      {
        title: "Nada sai pela metade",
        description:
          "Se faltar uma informação, como o link, o e-mail é recusado antes de entrar na fila.",
        technicalNote: "defineMailTemplate com requiredProps.",
      },
      {
        title: "Trocar de serviço sem reescrever",
        description:
          "Dá para começar com um serviço de envio e mudar para outro só na configuração.",
        technicalNote: "Resend, HubSpot transacional, SMTP de desenvolvimento e fake.",
      },
      {
        title: "Respeitar quem pediu para sair",
        description:
          "Se você ligar a sua lista de quem pediu para sair, essas pessoas deixam de receber os e-mails marcados como opcionais.",
        technicalNote: "Lista de supressão e links assinados nos modelos optOut.",
      },
      {
        title: "Apagar o que é secreto",
        description: "Códigos de acesso e links de senha são apagados depois do envio.",
      },
    ],
    avoidWhen: [
      "Com o HubSpot como serviço de envio, se o e-mail precisa de anexo. Ele recusa.",
      "Com o HubSpot, em e-mail de divulgação que precisa do botão de descadastro do próprio leitor de e-mail.",
    ],
    instrument:
      "O e-mail é montado no modelo e lacrado; com o serviço fora por instantes, espera a vez e sai depois com o mesmo selo.",
  },
  "kit-mcp": {
    plain: {
      name: "Porta para assistentes de IA",
      tagline: "Assistentes de IA usam funções do seu sistema, cada um só no que pode.",
      summary:
        "MCP é um padrão para um assistente de IA usar funções de outro sistema. Esta biblioteca abre essa porta com as mesmas funções que o seu assistente já usa. Cada pedido passa pela mesma conferência de permissão e de dados.",
      scenario:
        "Um vendedor pergunta ao assistente de IA do computador dele se um item tem em estoque. O assistente se conecta ao sistema da empresa, se identifica e consulta. O que exige login nem aparece para quem não se identificou.",
      withoutIt:
        "Cada assistente ganha uma ligação própria, com as regras escritas de novo, e uma delas pode esquecer de conferir quem está pedindo.",
    },
    technical: {
      howItWorks:
        "É um handler de Request para Response no Bun.serve, sem estado, que usa o mesmo registro de ferramentas e o mesmo runTool do assistente. Quem chama é identificado por um gancho de autenticação, nunca pelo corpo do pedido. No mesmo endereço ele atende a revisão atual do MCP e o handshake initialize das anteriores.",
    },
    capabilities: [
      {
        title: "Declarou uma vez, vale nas duas portas",
        description: "O que o seu assistente sabe fazer também serve a assistentes de fora.",
        technicalNote: "O ToolRegistry é o mesmo objeto.",
      },
      {
        title: "Esconde o que a pessoa não pode ver",
        description: "Para quem não tem permissão, a função responde como se não existisse.",
        technicalNote: "Fica fora do tools/list e responde Unknown tool.",
      },
      {
        title: "Freio contra excesso",
        description:
          "Há limite de tamanho, de pedidos por minuto, de pedidos ao mesmo tempo e de demora.",
        technicalNote: "O tempo esgotado devolve erro, mas não cancela a ferramenta.",
      },
      {
        title: "Sozinho ou dentro do seu sistema",
        description: "Pode rodar separado ou dentro do sistema que você já tem.",
        technicalNote: "serveMcp ou createMcpServer(options).fetch.",
      },
    ],
    avoidWhen: [
      "Se o programa que vai se conectar precisa que este lado lembre da conversa anterior, deixe um canal aberto ou mande vários pedidos dentro de uma única mensagem.",
    ],
    instrument:
      "Dois assistentes de IA de fora entram pela porta MCP: o sem chave nem vê as ferramentas que pedem login; o com chave usa todas.",
  },
  "kit-queue": {
    plain: {
      name: "Fila de tarefas",
      tagline: "O que demora fica para depois, sem deixar ninguém esperando.",
      summary:
        "Algumas tarefas demoram ou falham, como gerar um relatório ou falar com outro sistema. O programa anota a tarefa numa fila no banco de dados, e um trabalhador em segundo plano executa. Sem você pedir, uma tarefa que falha não é repetida: ela fica marcada para alguém olhar. Se você permitir novas tentativas, ela pode rodar mais de uma vez e precisa aguentar isso.",
      scenario:
        "Alguém pede o relatório do mês e a tela responde na hora que o pedido foi anotado. O trabalhador pega a tarefa e gera o arquivo. Se o sistema reiniciar antes de ela começar, o pedido continua na fila.",
      withoutIt:
        "A tela trava esperando, o pedido some quando o programa reinicia ou duas máquinas fazem o mesmo serviço.",
    },
    technical: {
      howItWorks:
        "A fila é uma tabela no Postgres, e o worker reserva lotes com FOR UPDATE SKIP LOCKED num único comando. Cada job reservado tem um lease renovado enquanto roda, e quem perdeu o lease não grava por cima de quem assumiu. Com uma tentativa, o padrão, falha, queda ou desligamento no meio encerram o job como morto. Com mais tentativas, ele volta para a fila.",
    },
    capabilities: [
      {
        title: "Tentar de novo quando faz sentido",
        description:
          "Você escolhe quantas vezes a tarefa pode ser tentada, com intervalos que crescem.",
        technicalNote: "Backoff com variação, PermanentJobError e RetryLaterError.",
      },
      {
        title: "Tarefas com hora marcada",
        description:
          "Roda algo todo dia ou de tempos em tempos, no máximo uma vez por horário, mesmo com várias máquinas.",
        technicalNote: "cron ou everyMs. Um horário perdido com tudo desligado não é recuperado.",
      },
      {
        title: "O lento não trava o resto",
        description: "Um serviço externo demorado só atrasa a fila dele.",
        technicalNote: "Um pool de conexões por fila.",
      },
      {
        title: "Salva junto com a mudança",
        description:
          "A tarefa pode ser salva na mesma operação que a sua mudança no banco de dados: ou as duas ficam, ou nenhuma.",
        technicalNote: "enqueueJob dentro da sua transação.",
      },
      {
        title: "Teste sem banco de dados",
        description: "Os testes rodam na memória, com um relógio que você adianta na mão.",
        technicalNote: "createMemoryQueue, createFakeClock e runQueueConformance.",
      },
    ],
    avoidWhen: [
      "Se o programa que executa as tarefas não roda em Bun, o motor de JavaScript que esta fila usa para falar com o banco de dados.",
    ],
    instrument:
      "O ponteiro passa e cada tarefa é feita uma vez. A que falha não é repetida sozinha: fica marcada para alguém olhar.",
  },
  "kit-react": {
    plain: {
      name: "Tela que se atualiza sozinha",
      tagline: "Telas em React mudam quando algo acontece no sistema, sem recarregar.",
      summary:
        "React é uma ferramenta para montar telas de sites. Atualizar uma tela ao vivo dá trabalho: é preciso abrir a conexão, fechar quando a tela sai e não abrir duas vezes. Este pacote faz essa ligação entre a tela e quem recebe os avisos.",
      scenario:
        "A pessoa acompanha um pedido numa página. Quando o pedido é despachado, o nome da transportadora aparece sozinho. Ao fechar a página, ela para de escutar.",
      withoutIt:
        "Cada tela inventa a sua ligação, e aparecem conexões que ficam abertas à toa e informação velha parada na tela.",
    },
    technical: {
      howItWorks:
        "Um RealtimeProvider entrega um único cliente aos componentes, e a assinatura depende só do nome do canal e de haver ou não um poll. Funções novas a cada render são lidas por uma ref e não assinam de novo. Reconexão, retomada e polling ficam no kit-realtime-client, sem React.",
    },
    capabilities: [
      {
        title: "Acompanhar um assunto",
        description: "A tela diz o que quer acompanhar e o que fazer quando chega um aviso.",
        technicalNote: "useChannelEvents, com o formato do canal compartilhado com o servidor.",
      },
      {
        title: "Saber se está ao vivo",
        description: "Dá para mostrar na tela se a atualização está funcionando.",
        technicalNote: "useRealtimeStatus: idle, connecting, open ou polling.",
      },
      {
        title: "Esperar saber quem é",
        description: "Enquanto a pessoa não foi carregada, a tela não escuta nada.",
        technicalNote: "Passe null como chave.",
      },
      {
        title: "Página que chega pronta",
        description:
          "A página montada antes de chegar à pessoa não tenta se conectar antes da hora.",
        technicalNote: "O status é idle durante a renderização no servidor.",
      },
    ],
    avoidWhen: [],
    instrument:
      "Numa página em React, chega um aviso e só a linha que mudou é reescrita; o resto fica parado, sem recarregar a página.",
  },
  "kit-realtime": {
    plain: {
      name: "Avisos ao vivo",
      tagline: "O sistema avisa quem está com a tela aberta quando algo muda.",
      summary:
        "Sem isso, a tela só descobre uma mudança se a pessoa recarregar ou se o site ficar perguntando de tempos em tempos. Aqui você cria canais, que são assuntos, e diz quem pode escutar cada um. Quando o seu sistema grava o aviso junto com a mudança no banco de dados, ele fica registrado mesmo que o sistema esteja reiniciando.",
      scenario:
        "Uma pessoa acompanha a entrega por um link. Alguém marca o pedido como enviado e a página dela recebe o aviso. Se a internet dela caiu por um instante, na volta ela recebe o que perdeu ou busca a situação atual.",
      withoutIt:
        "Gente olhando informação velha, o banco de dados respondendo sem parar se algo mudou e o risco de alguém acompanhar o pedido de outra pessoa.",
    },
    technical: {
      howItWorks:
        "Quem muda o estado grava o evento numa tabela de saída (outbox) na mesma transação, e o hub lê essa tabela quando o Postgres avisa. Cada evento é serializado uma vez e publicado pelo pub/sub nativo do Bun. A permissão é conferida a cada assinatura, e proibido, inexistente e mal formado respondem igual.",
    },
    capabilities: [
      {
        title: "Cada um escuta só o que pode",
        description:
          "Cada canal diz quem acompanha: o dono, um administrador, quem tem o link secreto ou qualquer pessoa.",
        technicalNote: "token, same_user, owner, owner_or_admin, admin e public.",
      },
      {
        title: "Retomar depois de uma queda",
        description: "A tela recebe o que perdeu ou é avisada para ler tudo de novo.",
        technicalNote: "O cliente manda o último id visto, e a resposta pode vir com resync.",
      },
      {
        title: "Muita gente ao mesmo tempo",
        description: "O aviso é preparado uma vez e entregue a todos.",
        technicalNote: "Gasta menos processador que um laço por socket e mais memória por conexão.",
      },
      {
        title: "Proteções já ligadas",
        description:
          "Há limite de conexões, de mensagens e de tamanho, e quem não acompanha o ritmo é desconectado.",
        technicalNote: "Só aceita as origens que você listar.",
      },
    ],
    avoidWhen: [
      "Para mandar dado sigiloso ou grande dentro do aviso. O aviso serve para a tela saber o que buscar de novo.",
    ],
    instrument:
      "Um aviso sai do centro e chega ao mesmo tempo a todas as telas liberadas. A tela sem permissão não recebe nada.",
  },
  "kit-realtime-client": {
    plain: {
      name: "Receptor de avisos ao vivo",
      tagline: "A parte do navegador ou do celular que recebe os avisos e se recupera de quedas.",
      summary:
        "Conexão cai: o celular troca de rede, o computador dorme, o sistema reinicia. Este pacote reconecta sozinho e pede o que ficou para trás. Enquanto a conexão não volta, ele pode consultar o sistema de tempos em tempos, do jeito que você definir.",
      scenario:
        "A pessoa está num trem e o sinal some por um minuto. Quando volta, a conexão é refeita e a tela recebe o que aconteceu no intervalo, ou lê a situação de novo.",
      withoutIt: "A tela parece normal, mas parou de atualizar e ninguém percebe.",
    },
    technical: {
      howItWorks:
        "Um único WebSocket atende todas as assinaturas e só abre quando alguém assina. A reconexão usa espera exponencial com variação e retoma pelo último id de evento de cada canal, descartando repetidos. Não usa DOM nem framework, então roda no navegador, no celular e em testes.",
    },
    capabilities: [
      {
        title: "Reconectar sozinho",
        description: "Tenta de novo, esperando um pouco mais a cada falha.",
        technicalNote: "De 500 ms até 30 s por padrão.",
      },
      {
        title: "Plano B sem conexão",
        description:
          "A tela pode continuar se atualizando, perguntando ao sistema de tempos em tempos.",
        technicalNote: "Depois de 2 falhas, chama a sua função poll.",
      },
      {
        title: "Sem aviso repetido",
        description: "Um aviso que já chegou é descartado.",
      },
      {
        title: "Testar sem o sistema no ar",
        description: "Há um receptor de mentira para testar as telas.",
        technicalNote: "createFakeRealtimeClient e createFakeSocketHarness.",
      },
    ],
    avoidWhen: [],
    instrument:
      "A conexão cai e os avisos esperam do lado do sistema; quando ela volta, o celular recebe o que perdeu, em ordem.",
  },
  "kit-tools": {
    plain: {
      name: "Funções que a IA pode usar",
      tagline: "Descreva uma função uma vez e use no seu assistente e em assistentes de fora.",
      summary:
        "Para uma IA fazer algo, como consultar um estoque, alguém precisa dizer o que a função faz, o que ela recebe e quem pode usar. Aqui isso é escrito uma vez. Todo pedido segue o mesmo caminho: confere a permissão, confere o que entrou, executa e confere o que saiu.",
      scenario:
        "A consulta de estoque é descrita uma vez e serve ao assistente da loja e a um assistente de fora, com a mesma regra de acesso. Um pedido sem o código do produto é recusado antes de a consulta rodar.",
      withoutIt:
        "A mesma função é reescrita em cada lugar, e basta um deles esquecer uma conferência para alguém ver o que não devia.",
    },
    technical: {
      howItWorks:
        "defineTool valida a declaração quando o processo sobe, e runTool faz permissão, validação de entrada, execução e validação de saída sem lançar exceção. O validador é um subconjunto de JSON Schema escrito no próprio pacote, sem dependência. Um campo a mais na saída só é barrado se o schema de saída tiver additionalProperties false.",
    },
    capabilities: [
      {
        title: "Uma descrição para os dois lados",
        description: "O assistente próprio e o de fora usam a mesma função.",
        technicalNote: "kit-ai e kit-mcp consomem a mesma ToolDefinition.",
      },
      {
        title: "Controle de quem usa",
        description:
          "A função é aberta ou exige login, e quem está pedindo é reconhecido pelo login, nunca pelo texto que digitou.",
        technicalNote: "context.principal, vindo da sessão.",
      },
      {
        title: "Entrada e saída conferidas",
        description: "O que não bate com o formato descrito é recusado.",
        technicalNote: "Falhas chegam como bad_input ou bad_output.",
      },
      {
        title: "O erro aparece cedo",
        description: "Uma descrição incompleta impede o programa de subir e diz como corrigir.",
      },
    ],
    avoidWhen: [
      "Se você precisa do JSON Schema completo, o padrão para descrever o formato de dados. O validador cobre só uma parte.",
    ],
    instrument:
      "Uma ferramenta descrita uma vez atende o seu assistente e os de fora pelas mesmas verificações; um pedido incompleto é barrado antes de chegar a ela e volta como recusa.",
  },
  "kit-workflow": {
    plain: {
      name: "Processo com aprovação",
      tagline: "A IA prepara, uma pessoa aprova e só então a ação acontece.",
      summary:
        "Alguns processos têm várias etapas, e uma delas não pode acontecer sem o aval de alguém, como mandar uma mensagem a um cliente. Você define as etapas em ordem, e a IA não pula nem troca essa ordem: só um salto que você mesmo declarou deixa uma etapa de fora. Cada passo fica anotado, então dá para saber o que aconteceu e retomar do ponto certo.",
      scenario:
        "A IA escreve o rascunho de um aviso. Uma pessoa lê e aprova, ou pede ajuste, e só com a aprovação o aviso é enviado. Se ninguém responder hoje, o processo espera sem gastar com IA.",
      withoutIt:
        "A mensagem sai sem revisão, uma queda no meio deixa todo mundo sem saber em que pé está e as novas tentativas gastam sem limite.",
    },
    technical: {
      howItWorks:
        "O fluxo é uma declaração com etapas de agente, checagem, aprovação (gate) e ação, e o estado é sempre recalculado de um log que só recebe acréscimos, em memória ou Postgres. A aprovação é exigida no reducer e conferida de novo por quem executa. Um efeito externo pode rodar mais de uma vez depois de uma queda, por isso a ação recebe sempre a mesma chave de idempotência.",
    },
    capabilities: [
      {
        title: "Parar e perguntar",
        description: "O processo mostra à pessoa o que será feito e grava a decisão dela.",
        technicalNote: "messagePreviewGate, choiceGate e criticalActionGate.",
      },
      {
        title: "Uma saída em vez de chute",
        description:
          "Se você ligar essa opção, a IA pode fazer uma pergunta ou dizer o que travou, em vez de concluir de qualquer jeito.",
        technicalNote: "outcomes na etapa: needs_decision e blocked_external.",
      },
      {
        title: "Limite de gasto e de tentativas",
        description:
          "Passou do orçamento que você definiu ou das tentativas permitidas, o caso para e vai para uma pessoa.",
        technicalNote: "paused_budget e needs_intervention.",
      },
      {
        title: "Ouvir o que vem de fora",
        description:
          "Uma resposta do cliente pode fazer o processo voltar a uma etapa anterior, mas nunca pular uma aprovação.",
        technicalNote: "Sinais contados uma vez por chave.",
      },
      {
        title: "Pular o que não for preciso",
        description:
          "Você pode declarar que uma etapa seguinte fica de fora quando o caso não precisa dela, e o salto nunca deixa uma ação sem a aprovação que a protege.",
        technicalNote: "skip: { to, when }, gravado no log.",
      },
      {
        title: "Histórico guardado",
        description:
          "Cada passo fica registrado, e no Postgres o registro não é alterado nem apagado.",
        technicalNote: "Gatilhos recusam UPDATE, DELETE e TRUNCATE.",
      },
    ],
    avoidWhen: [
      "Se vários programas vão mexer no mesmo processo sem o adaptador de fila. Eles não se coordenam.",
      "Se você não pode parar todos os programas que mexem nos processos para trocar de versão. A troca não pode ser feita aos poucos e, depois que a versão nova grava, não há volta para a anterior.",
    ],
    instrument:
      "A IA escreve, uma etapa opcional é pulada, o processo para diante da pessoa e só segue quando ela aprova; tudo fica anotado.",
  },
  skills: {
    plain: {
      name: "Manuais para agentes de IA",
      tagline: "Coloca no seu projeto o manual que ensina a IA a usar cada biblioteca.",
      summary:
        "Um agente de código, a IA que escreve programas, erra quando não conhece a versão da biblioteca que você usa. As bibliotecas do kit já vêm com um manual para a IA, chamado skill. Um comando copia esses manuais para o seu projeto.",
      scenario:
        "A equipe atualiza a biblioteca de e-mail e roda o comando de instalação. O manual do projeto passa a ser o da versão nova. Se o projeto tiver a conferência automática ligada, quem esquecer é avisado por ela.",
      withoutIt:
        "A IA trabalha de memória, usa uma função que mudou ou não existe, e o erro só aparece depois.",
    },
    technical: {
      howItWorks:
        "O th-skills procura a pasta skills dos pacotes @tropicalhub instalados, copia para .claude/skills e .agents/skills e marca o que criou. Ele compara o conteúdo por hash, copia de forma atômica e não sobrescreve uma pasta sua sem --force.",
    },
    capabilities: [
      {
        title: "Um comando instala tudo",
        description: "Os manuais das bibliotecas do kit instaladas vão para o projeto de uma vez.",
        technicalNote: "th-skills install, na raiz do workspace.",
      },
      {
        title: "Limpa o que sobrou",
        description: "Na próxima instalação, sai o manual do pacote que você removeu.",
      },
      {
        title: "Não mexe no que é seu",
        description:
          "Além das pastas que ele mesmo criou, só atualiza o trecho marcado dele no AGENTS.md e no CLAUDE.md, se existirem.",
        technicalNote: "Cada uma leva um marcador .th-skills.json.",
      },
      {
        title: "Avisa quando está desatualizado",
        description: "Uma verificação falha quando o manual salvo não bate com o pacote instalado.",
        technicalNote: "th-skills check, só de leitura.",
      },
      {
        title: "Confere o seu próprio manual",
        description: "Quem publica um pacote valida o manual antes de publicar.",
        technicalNote: "th-skills validate.",
      },
    ],
    avoidWhen: [],
    instrument:
      "Uma biblioteca muda de versão, a cópia do manual no projeto fica marcada como velha, e um comando traz a nova.",
  },
};
