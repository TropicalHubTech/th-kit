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

Persona e textos para o cliente final, ferramentas do domínio, a tabela de mensagens, a fila e o painel de ligar e desligar ficam no projeto. A fila (`kit-queue`) e o e-mail (`kit-mail`) estão em `docs/next.md`.
