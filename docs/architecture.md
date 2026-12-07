# Arquitetura

O kit extrai da Meigana só o que já provou a segunda aparição: a feature é uma declaração, o que não muda entre duas features mora aqui uma vez. Regra completa na skill `th-capacidades-base`.

```mermaid
flowchart LR
  subgraph Declaração["O que o projeto escreve"]
    T[defineTool]
    A[defineAssistant]
    C[defineChannel]
  end
  subgraph Kit["O que o kit entrega"]
    TOOLS[kit-tools<br/>registro + runTool]
    AI[kit-ai<br/>provedor, livro de custo, laço, defesas]
    MCP[kit-mcp<br/>servidor MCP por HTTP]
    RT[kit-realtime<br/>canais + hub]
    CL[kit-realtime-client<br/>reconexão, retomada, polling]
    RE[kit-react<br/>hooks]
  end
  T --> TOOLS
  TOOLS --> AI
  TOOLS --> MCP
  A --> AI
  C --> RT
  AI -- resposta pronta --> OUT[(outbox no Postgres)]
  OUT -- LISTEN/NOTIFY + varredura --> RT
  RT -- pub/sub nativo --> CL
  CL --> RE
```

## Princípios

1. **Núcleo sem dependência e sem framework.** `kit-tools`, `kit-ai`, `kit-mcp`, `kit-realtime` e o cliente só usam `Bun`, `fetch` e `WebSocket`. O adaptador React é fino e só cola o ciclo de vida.
2. **Interface estreita e fake obrigatória.** Provedor de IA, livro de custo e outbox têm implementação real e em memória, com o mesmo contrato testado nas duas.
3. **Declaração em vez de código.** Declaração incompleta lança na subida com o conserto na mensagem.
4. **Uma ferramenta, duas portas.** O tipo `ToolDefinition` e `runTool` vivem em `kit-tools`; o laço do assistente e o servidor MCP só os consomem. Recusa e resposta são idênticas nas duas (teste de paridade em `examples/`).
5. **Serviço externo fora da requisição.** O kit não chama o modelo dentro de uma requisição do usuário: quem grava a mensagem enfileira, o worker chama `answer(...)` e grava o evento no outbox; o navegador recebe pelo canal, com retomada sem perda.
6. **Desempenho com número.** Todo caminho quente tem medição em `docs/performance.md` e orçamento que quebra o CI quando estoura.

## Fluxo de uma resposta de IA

```mermaid
sequenceDiagram
  participant Web as Tela (kit-react)
  participant API as API do projeto
  participant W as Worker do projeto
  participant AI as kit-ai (answer)
  participant DB as Postgres
  participant Hub as kit-realtime (hub)
  Web->>API: envia mensagem
  API->>DB: grava mensagem pendente + job (mesma transação)
  API-->>Web: 202 pendente
  Web->>Hub: assina canal (segue com retomada)
  W->>AI: answer(assistente, { provider, ledger }, entrada)
  AI->>DB: reserva custo (trava por chave)
  AI->>AI: laço: modelo pede ferramenta, base valida e executa
  AI->>DB: acerto do custo real
  W->>DB: grava resposta + evento no outbox (mesma transação)
  DB-->>Hub: NOTIFY realtime
  Hub-->>Web: evento (um publish nativo para todos os sockets)
  Web->>API: lê o estado completo (onResync / evento)
```

## Fora do kit

Persona e textos para o cliente final, ferramentas do domínio, a tabela de mensagens, o painel de ligar e desligar, os modelos de e-mail com marca e texto, e os tipos de job do negócio ficam no projeto. A fila e o e-mail são do kit (`kit-queue`, `kit-mail`): o projeto só declara jobs e modelos.

## Fila e e-mail

```mermaid
flowchart LR
  API[API: transação do projeto] -- enqueueJob na mesma transação --> J[(tabela jobs)]
  J -- NOTIFY jobs --> W[kit-queue: worker]
  W -- um laço e um pool por fila --> H[handlers declarados com defineJob]
  H -- mail.send --> M[kit-mail: Mailer]
  M --> P[provedor: Resend, SMTP de dev ou fake]
  H -- outcome tipado --> O[(outbox do kit-realtime)]
```

A requisição grava o job na mesma transação da mudança. O worker reivindica com `FOR UPDATE SKIP LOCKED` (um comando por lote), renova a lease por batimento, recua com jitter e solta o que sobrou ao desligar. Chamada paga ou externa fica em fila própria, com `attempts: 1`. O e-mail é um job comum: o `Mailer` renderiza o modelo declarado, aplica supressão e descadastro e apaga as props sensíveis do payload quando o envio termina. Medidas em `docs/performance.md`.
