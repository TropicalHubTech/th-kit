# Architecture

The kit only accepts what has already proven a second appearance in production: a feature is a declaration, and whatever does not change between two features lives here once.

```mermaid
flowchart LR
  subgraph Declaration["What the project writes"]
    T[defineTool]
    A[defineAssistant]
    C[defineChannel]
  end
  subgraph Kit["What the kit provides"]
    TOOLS[kit-tools<br/>registry + runTool]
    AI[kit-ai<br/>provider, cost ledger, loop, defenses]
    MCP[kit-mcp<br/>MCP server over HTTP]
    RT[kit-realtime<br/>channels + hub]
    CL[kit-realtime-client<br/>reconnection, resume, polling]
    RE[kit-react<br/>hooks]
  end
  T --> TOOLS
  TOOLS --> AI
  TOOLS --> MCP
  A --> AI
  C --> RT
  AI -- ready answer --> OUT[(outbox in Postgres)]
  OUT -- LISTEN/NOTIFY + sweep --> RT
  RT -- native pub/sub --> CL
  CL --> RE
```

## Principles

1. **Core with no dependencies and no framework.** `kit-tools`, `kit-ai`, `kit-mcp`, `kit-realtime` and the client only use `Bun`, `fetch` and `WebSocket`. The React adapter is thin and only wires up the lifecycle.
2. **Narrow interface and a mandatory fake.** The AI provider, the cost ledger and the outbox have a real and an in-memory implementation, with the same contract tested on both.
3. **Declaration instead of code.** An incomplete declaration throws at startup with the fix in the message.
4. **One tool, two doors.** The `ToolDefinition` type and `runTool` live in `kit-tools`; the assistant loop and the MCP server only consume them. Refusal and response are identical on both (parity test in `examples/`).
5. **External service outside the request.** The kit does not call the model inside a user request: whoever stores the message enqueues a job, the worker calls `answer(...)` and writes the event to the outbox; the browser receives it through the channel, with lossless resume.
6. **Performance backed by numbers.** Every hot path has a measurement in `docs/performance.md` and a budget that breaks CI when exceeded.

## Flow of an AI answer

```mermaid
sequenceDiagram
  participant Web as Screen (kit-react)
  participant API as Project API
  participant W as Project worker
  participant AI as kit-ai (answer)
  participant DB as Postgres
  participant Hub as kit-realtime (hub)
  Web->>API: sends message
  API->>DB: stores pending message + job (same transaction)
  API-->>Web: 202 pending
  Web->>Hub: subscribes to channel (follows with resume)
  W->>AI: answer(assistant, { provider, ledger }, input)
  AI->>DB: reserves cost (lock by key)
  AI->>AI: loop: model asks for a tool, the base validates and runs it
  AI->>DB: settles the real cost
  W->>DB: stores answer + event in the outbox (same transaction)
  DB-->>Hub: NOTIFY realtime
  Hub-->>Web: event (one native publish for all sockets)
  Web->>API: reads the full state (onResync / event)
```

## Outside the kit

The persona and end-customer copy, the domain tools, the messages table, the on/off switch panel, the branded mail templates and copy, and the business job types stay in the project. The queue and mail are part of the kit (`kit-queue`, `kit-mail`): the project only declares jobs and templates.

## Queue and mail

```mermaid
flowchart LR
  API[API: project transaction] -- enqueueJob in the same transaction --> J[(jobs table)]
  J -- NOTIFY jobs --> W[kit-queue: worker]
  W -- one loop and one pool per queue --> H[handlers declared with defineJob]
  H -- mail.send --> M[kit-mail: Mailer]
  M --> P[provider: Resend, dev SMTP or fake]
  H -- typed outcome --> O[(kit-realtime outbox)]
```

The request writes the job in the same transaction as the change. The worker claims jobs with `FOR UPDATE SKIP LOCKED` (one command per batch), renews the lease with a heartbeat, backs off with jitter and releases what is left on shutdown. A paid or external call goes in its own queue, with `attempts: 1`. Mail is an ordinary job: the `Mailer` renders the declared template, applies suppression and unsubscribe, and wipes the sensitive props from the payload once sending finishes. Measurements in `docs/performance.md`.
