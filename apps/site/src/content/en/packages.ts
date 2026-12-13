import type { PackageContent } from "../types.ts";

export const packages: Record<string, PackageContent> = {
  "kit-ai": {
    plain: {
      name: "AI assistant with a spending limit",
      tagline: "An AI assistant with the spending ceiling you set.",
      summary:
        "Every question to an AI costs money, and whoever asks may try to talk the assistant into doing something it should not. Here you describe the assistant: what it does, what it may look up and how much it may spend. Before paying for an answer the kit sets the money aside, and before the answer is delivered it checks what came back.",
      scenario:
        "In a tool shop, a customer asks whether there is a hammer. The assistant checks the stock through the only door the team opened and answers about that alone. If the month's budget is gone, the paid call is never made: the kit gives the reason and your system chooses the notice to show.",
      withoutIt:
        "Heavy use turns into a large bill nobody watched growing. And a well crafted sentence in the chat can make the assistant repeat its internal instructions.",
    },
    technical: {
      howItWorks:
        "An assistant is a declaration of role, tools, answer shape and limits, and answer() always runs the same order: free screening, reservation, tool loop, settlement and reply checks. Spend is kept in a ledger in millionths of a dollar, and the Postgres one reserves under a lock so two workers do not fight for the last cent. User text is delimited and never enters the system prompt.",
    },
    capabilities: [
      {
        title: "A ceiling on spending",
        description:
          "You decide how much may be spent and how many questions each person asks per hour and per day.",
        technicalNote:
          "Monthly and per-scope ceilings, reserved first and settled after. Use the Postgres ledger in production.",
      },
      {
        title: "Answers checked before they leave",
        description:
          "Each answer is reviewed automatically, so it does not hand out internal rules or arrive in the wrong shape.",
        technicalNote:
          "Control code, rule recitation, links when you forbid them, schema and your validate.",
      },
      {
        title: "Looks up only what you allowed",
        description: "The assistant uses the functions listed in its description and no others.",
        technicalNote: "A public assistant cannot use a tool that needs sign-in.",
      },
      {
        title: "Test without paying",
        description: "You can try everything with a pretend AI that answers what you tell it to.",
        technicalNote: "createFakeProvider and the runAbuseSuite suite.",
      },
    ],
    avoidWhen: [],
    instrument:
      "A person asks, the assistant looks something up with a tool of your system and writes the answer; before each paid call the kit sets the money aside, never going past the ceiling.",
  },
  "kit-auth": {
    plain: {
      name: "Sign-in and sessions",
      tagline: "Sign in with an e-mailed code or a password, with a brake on repeated tries.",
      summary:
        "Sign-in looks simple, but it is where attackers try first. This library does the delicate part: it creates the code your system e-mails, or checks the password, keeps the person signed in and limits the attempts. Your users stay in your own table, the way you keep them.",
      scenario:
        "A person types their e-mail and receives an eight digit code that works for ten minutes. They type it in the same browser and they are in. If they lose their phone, everything signed in to the account can be closed at once.",
      withoutIt:
        "A stranger tries passwords without end, learns who has an account from the different answers or reuses a code that was already spent.",
    },
    technical: {
      howItWorks:
        "The kit does not store your users: you tell it how to look an account up. The session token travels in a __Host- cookie and the database keeps only its hash. Single use, attempt counts and quotas are decided in the store, so with the Postgres store they hold with simultaneous requests and several processes. An address without an account gets the same answer and the same work as one with an account.",
    },
    capabilities: [
      {
        title: "Sign in without a password",
        description: "The e-mailed code works once, only in the browser that asked for it.",
        technicalNote: "8 digits, 10 minutes and 5 tries by default.",
      },
      {
        title: "Passwords nobody can read back",
        description:
          "Passwords are optional. Only a one-way fingerprint is stored, and testing guesses is slow on purpose.",
        technicalNote: "argon2id through Bun.password, at least 10 characters.",
      },
      {
        title: "Sign out everywhere",
        description: "One action closes every open session of the account.",
        technicalNote: "endAllSessions raises the account epoch.",
      },
      {
        title: "A brake on repeated tries",
        description:
          "Too many attempts are held off for a while, and a browser the owner signed in with keeps its own room.",
        technicalNote: "Limits per address and network, with a daily budget of wrong guesses.",
      },
      {
        title: "Ready to plug into a site",
        description:
          "It comes with the parts for the system side and for the screen side, ready to connect.",
        technicalNote:
          "Bun.serve routes, a browser client and React hooks. Memory and Postgres stores pass the same suite.",
      },
    ],
    avoidWhen: [
      "You want the library to handle registration, roles or invitations. Those stay in your system.",
    ],
    instrument:
      "All eight digits of the code must line up to open the lock; a wrong guess uses up one of five tries.",
  },
  "kit-hubspot": {
    plain: {
      name: "Connection to HubSpot",
      tagline: "Your system reads and writes in HubSpot without blindly repeating a write.",
      summary:
        "HubSpot is where many companies keep contacts and deals. When another system writes there and no reply comes back, repeating can create the same record twice. This library makes the calls, says what went wrong and does not repeat an unconfirmed write by itself. It also points out in your code the old HubSpot addresses that are losing support.",
      scenario:
        "A form on the website creates a contact and the network fails at that moment. The kit says it cannot tell whether the contact was saved. Your system can check before trying again.",
      withoutIt:
        "Duplicate contacts, errors that only say it failed and a connection stuck on an old address that no longer gets fixes.",
    },
    technical: {
      howItWorks:
        "It is one contract over the date-versioned REST API, with typed errors that carry neither HubSpot's message nor your request. A 429 with a short wait is retried, writes included, because HubSpot refuses before processing. A dropped network, a timeout or a 5xx on a write becomes unknown_outcome. The fake is the real client running over an account in memory.",
    },
    capabilities: [
      {
        title: "Read and write records",
        description:
          "Finds, creates, updates, archives and links records such as contacts and deals.",
        technicalNote: "get, batchGet, search, create, update, upsert, archive and associations.",
      },
      {
        title: "Know a notice is genuine",
        description:
          "When HubSpot tells your system about a change, the kit checks that the notice came from HubSpot.",
        technicalNote: "Webhook signature v3. Dropping repeated notices is up to you.",
      },
      {
        title: "Test without touching the real account",
        description: "Tests run against a pretend HubSpot that lives in memory.",
        technicalNote: "createFakeHubspot and runHubspotConformance.",
      },
      {
        title: "Find what is losing support",
        description:
          "One command lists the old addresses in your code and what to use instead where there is one, and changes nothing.",
        technicalNote: "kit-hubspot check, with a verdict per path.",
      },
    ],
    avoidWhen: [
      "In a browser or a phone app. The key opens your customers' data, so this runs on the company's server only.",
    ],
    instrument:
      "Your system writes to HubSpot and the confirmation is lost; instead of writing again, it first checks whether the record arrived.",
  },
  "kit-mail": {
    plain: {
      name: "E-mail sending",
      tagline: "The system's e-mails, from a ready template, sent in the background.",
      summary:
        "Most systems send e-mail: sign-in codes, receipts, password resets. Sending during the click keeps the screen waiting, and a failure of the sending service becomes a lost e-mail. Here you write the template once, and sending goes into a queue that tries again a few times when the service fails.",
      scenario:
        "A person finishes a purchase and sees the confirmation at once, while the receipt waits in the queue. If the e-mail service fails for a few seconds, the queue tries again with the same identifier, so the service can tell it is the same e-mail.",
      withoutIt:
        "A receipt that vanishes when the service hiccups, the same e-mail arriving twice and a password reset link kept in the database forever.",
    },
    technical: {
      howItWorks:
        "Each send is a kit-queue job with up to 5 attempts and one idempotency key, so protection against repeats depends on the provider honoring that key. The layout escapes all text, accepts only http, https and mailto links and builds the plain text from the same blocks. The e-mail data is wiped from the job once it is sent or given up.",
    },
    capabilities: [
      {
        title: "Nothing goes out half done",
        description:
          "If a piece is missing, such as the link, the e-mail is refused before it is queued.",
        technicalNote: "defineMailTemplate with requiredProps.",
      },
      {
        title: "Change services without rewriting",
        description: "Start with one sending service and move to another in the configuration.",
        technicalNote: "Resend, HubSpot transactional, a development SMTP and a fake.",
      },
      {
        title: "Respect people who left",
        description:
          "Plug in your list of people who left and they stop receiving the e-mails marked as optional.",
        technicalNote: "Suppression list and signed links on optOut templates.",
      },
      {
        title: "Wipe what is secret",
        description: "Sign-in codes and password links are wiped after sending.",
      },
    ],
    avoidWhen: [
      "With HubSpot as the sending service, when the e-mail needs an attachment. It refuses.",
      "With HubSpot, for promotional e-mail that needs the unsubscribe button of the mail reader itself.",
    ],
    instrument:
      "The e-mail is composed on the template and sealed; with the service briefly down it waits, then leaves with the same seal.",
  },
  "kit-mcp": {
    plain: {
      name: "Door for AI assistants",
      tagline: "AI assistants use functions of your system, each only where allowed.",
      summary:
        "MCP is a standard for an AI assistant to use functions of another system. This library opens that door with the same functions your own assistant already uses. Every request goes through the same permission and data checks.",
      scenario:
        "A salesperson asks the AI assistant on their computer whether an item is in stock. The assistant connects to the company system, identifies itself and looks it up. What needs sign-in does not even show to someone who has not identified.",
      withoutIt:
        "Each assistant gets its own connection, with the rules written again, and one of them may forget to check who is asking.",
    },
    technical: {
      howItWorks:
        "It is a stateless Request to Response handler on Bun.serve that uses the same tool registry and the same runTool as the assistant. An authentication hook identifies the caller, never the request body. One address serves the current MCP revision and the initialize handshake of earlier ones.",
    },
    capabilities: [
      {
        title: "Declared once, served at both doors",
        description: "What your assistant can do is also available to outside assistants.",
        technicalNote: "The ToolRegistry is the same object.",
      },
      {
        title: "Hides what a person may not see",
        description: "Without permission, a function answers as if it did not exist.",
        technicalNote: "Left out of tools/list and answered as Unknown tool.",
      },
      {
        title: "A brake on excess",
        description:
          "There are limits on size, requests per minute, requests at once and how long one may take.",
        technicalNote: "A timeout returns an error but does not cancel the tool.",
      },
      {
        title: "Alone or inside your system",
        description: "It can run on its own or inside the system you already have.",
        technicalNote: "serveMcp or createMcpServer(options).fetch.",
      },
    ],
    avoidWhen: [
      "The connecting program needs this side to remember the earlier conversation, keep a channel open or take several requests bundled in one message.",
    ],
    instrument:
      "Two AI assistants from outside come in through the MCP door: the one without a key does not even see the tools that need a login; the one with a key can use them all.",
  },
  "kit-queue": {
    plain: {
      name: "Task queue",
      tagline: "Slow work happens afterwards, so nobody waits.",
      summary:
        "Some tasks take long or fail, such as building a report or talking to another system. The program writes the task down in a queue in the database, and a background worker carries it out. Unless you ask, a failed task is not repeated: it stays marked for someone to look at. If you allow more attempts, it can run more than once and has to cope with that.",
      scenario:
        "Someone asks for the monthly report and the screen says at once that the request was taken. The worker picks the task up and builds the file. If the system restarts before it starts, the request is still in the queue.",
      withoutIt:
        "The screen freezes while waiting, the request disappears when the program restarts or two machines do the same work.",
    },
    technical: {
      howItWorks:
        "The queue is a Postgres table, and a worker claims batches with FOR UPDATE SKIP LOCKED in one statement. A claimed job holds a lease that is renewed while it runs, and a worker that lost it cannot write over the new owner. With one attempt, the default, a failure, a crash or a shutdown midway leaves the job dead. With more, it goes back to the queue.",
    },
    capabilities: [
      {
        title: "Retry when it makes sense",
        description: "You choose how many times a task may be tried, with growing pauses.",
        technicalNote: "Backoff with jitter, PermanentJobError and RetryLaterError.",
      },
      {
        title: "Scheduled tasks",
        description:
          "Runs something daily or every so often, at most once per time slot, even with several machines.",
        technicalNote: "cron or everyMs. A time missed while everything was off is not replayed.",
      },
      {
        title: "Slow work does not block the rest",
        description: "A sluggish outside service only delays its own queue.",
        technicalNote: "One connection pool per queue.",
      },
      {
        title: "Saved along with your change",
        description:
          "A task can be saved in the same operation as your database change: either both stay or neither does.",
        technicalNote: "enqueueJob inside your transaction.",
      },
      {
        title: "Test without a database",
        description: "Tests run in memory with a clock you move forward by hand.",
        technicalNote: "createMemoryQueue, createFakeClock and runQueueConformance.",
      },
    ],
    avoidWhen: [
      "The program that runs the tasks does not run on Bun, the JavaScript engine this queue uses to talk to the database.",
    ],
    instrument:
      "As the hand passes, each task is done once. One that fails is not retried on its own: it is set aside for someone to look at.",
  },
  "kit-react": {
    plain: {
      name: "Self-updating screen",
      tagline: "React screens change when something happens in the system, with no reload.",
      summary:
        "React is a tool for building website screens. Keeping a screen live takes care: open the connection, close it when the screen goes away and never open it twice. This package ties the screen to whatever receives the notices.",
      scenario:
        "A person follows an order on a page. When it ships, the carrier's name appears by itself. When the page closes, it stops listening.",
      withoutIt:
        "Every screen invents its own wiring, and you get connections left open for nothing and stale information sitting on screen.",
    },
    technical: {
      howItWorks:
        "A RealtimeProvider hands one client to the components, and a subscription depends only on the channel name and on whether you passed poll. New handler functions on each render are read through a ref and do not resubscribe. Reconnection, resume and polling live in kit-realtime-client, which has no React.",
    },
    capabilities: [
      {
        title: "Follow a subject",
        description:
          "The screen says what it wants to follow and what to do when a notice arrives.",
        technicalNote: "useChannelEvents, with a channel format shared with the server.",
      },
      {
        title: "Know whether it is live",
        description: "The screen can show whether updates are working.",
        technicalNote: "useRealtimeStatus: idle, connecting, open or polling.",
      },
      {
        title: "Wait until the person is known",
        description: "While the person is not loaded yet, the screen listens to nothing.",
        technicalNote: "Pass null as the key.",
      },
      {
        title: "Pages that arrive ready",
        description:
          "A page assembled before it reaches the person does not try to connect too early.",
        technicalNote: "The status is idle during server rendering.",
      },
    ],
    avoidWhen: [],
    instrument:
      "On a React page, a notice arrives and only the row that changed is rewritten; everything else stays still, and the page never reloads.",
  },
  "kit-realtime": {
    plain: {
      name: "Live notices",
      tagline: "The system tells whoever has the screen open when something changes.",
      summary:
        "Without it, a screen learns about a change only when the person reloads or the site keeps asking every so often. Here you create channels, which are subjects, and say who may listen to each. When your system writes the notice together with the change in the database, it is on record even while the system restarts.",
      scenario:
        "A person follows a delivery through a link. Someone marks the order as sent and their page receives the notice. If their internet dropped for a moment, on return they get what they missed or read the current state.",
      withoutIt:
        "People looking at old information, the database answering nonstop whether anything changed and the risk of someone following another person's order.",
    },
    technical: {
      howItWorks:
        "Whoever changes state writes the event to an outbox table in the same transaction, and the hub reads it when Postgres notifies. Each event is serialized once and published through Bun's native pub/sub. Permission is checked on every subscribe, and forbidden, missing and malformed answer the same.",
    },
    capabilities: [
      {
        title: "Each one hears only what is allowed",
        description:
          "Every channel says who follows it: the owner, an administrator, whoever holds the secret link or anyone.",
        technicalNote: "token, same_user, owner, owner_or_admin, admin and public.",
      },
      {
        title: "Resume after a drop",
        description: "The screen receives what it missed or is told to read everything again.",
        technicalNote: "The client sends the last id it saw, and the reply may say resync.",
      },
      {
        title: "Many people at once",
        description: "A notice is prepared once and delivered to everyone.",
        technicalNote: "Less processor than a loop over sockets, more memory per connection.",
      },
      {
        title: "Protections already on",
        description:
          "There are limits on connections, messages and size, and a reader that cannot keep up is disconnected.",
        technicalNote: "Only the origins you list are accepted.",
      },
    ],
    avoidWhen: [
      "To send secret or large data inside the notice. The notice tells a screen what to read again.",
    ],
    instrument:
      "One notice leaves the centre and reaches every allowed screen at the same moment. The screen without permission gets nothing.",
  },
  "kit-realtime-client": {
    plain: {
      name: "Live notice receiver",
      tagline: "The browser or phone side that receives the notices and recovers from drops.",
      summary:
        "Connections drop: the phone switches networks, the computer sleeps, the system restarts. This package reconnects by itself and asks for what was left behind. While the connection is down, it can check with the system every so often, in the way you define.",
      scenario:
        "A person is on a train and the signal goes for a minute. When it returns, the connection is rebuilt and the screen receives what happened meanwhile, or reads the state again.",
      withoutIt: "The screen looks fine, but it stopped updating and nobody notices.",
    },
    technical: {
      howItWorks:
        "A single WebSocket serves every subscription and opens only when someone subscribes. Reconnection uses exponential backoff with jitter and resumes from the last event id of each channel, dropping repeats. It touches no DOM and no framework, so it runs in a browser, on a phone and in tests.",
    },
    capabilities: [
      {
        title: "Reconnects by itself",
        description: "It tries again, waiting a little longer after each failure.",
        technicalNote: "From 500 ms up to 30 s by default.",
      },
      {
        title: "A fallback without a connection",
        description: "The screen can keep updating by asking the system every so often.",
        technicalNote: "After 2 failures it calls your poll function.",
      },
      {
        title: "No repeated notices",
        description: "A notice that already arrived is dropped.",
      },
      {
        title: "Test without the system running",
        description: "A pretend receiver lets you test screens.",
        technicalNote: "createFakeRealtimeClient and createFakeSocketHarness.",
      },
    ],
    avoidWhen: [],
    instrument:
      "The connection drops and notices wait on the system's side; when it returns, the phone receives what it missed, in order.",
  },
  "kit-tools": {
    plain: {
      name: "Functions an AI can use",
      tagline: "Describe a function once and use it in your assistant and in outside ones.",
      summary:
        "For an AI to do something, such as checking stock, someone has to say what the function does, what it receives and who may use it. Here that is written once. Every request follows the same path: check permission, check what came in, run and check what went out.",
      scenario:
        "The stock lookup is described once and serves both the shop's assistant and an outside one, under the same access rule. A request without the product code is refused before the lookup runs.",
      withoutIt:
        "The same function is rewritten in each place, and one forgotten check is enough for someone to see what they should not.",
    },
    technical: {
      howItWorks:
        "defineTool validates the declaration when the process starts, and runTool does permission, input check, execution and output check without throwing. The checker is a subset of JSON Schema written in the package, with no dependency. An extra output field is stopped only when the output schema sets additionalProperties false.",
    },
    capabilities: [
      {
        title: "One description for both sides",
        description: "Your own assistant and an outside one use the same function.",
        technicalNote: "kit-ai and kit-mcp consume the same ToolDefinition.",
      },
      {
        title: "Control over who uses it",
        description:
          "A function is open or needs sign-in, and who is asking is known by the sign-in, never by the text they typed.",
        technicalNote: "context.principal, taken from the session.",
      },
      {
        title: "Input and output checked",
        description: "Whatever does not fit the described shape is refused.",
        technicalNote: "Failures come back as bad_input or bad_output.",
      },
      {
        title: "Mistakes surface early",
        description:
          "An incomplete description stops the program from starting and says how to fix it.",
      },
    ],
    avoidWhen: [
      "You need full JSON Schema, the standard for describing the shape of data. The checker covers only part of it.",
    ],
    instrument:
      "One tool, described once, serves your own assistant and outside ones through the same checks; an incomplete request is turned back as a refusal before it reaches the tool.",
  },
  "kit-workflow": {
    plain: {
      name: "Process with approval",
      tagline: "The AI prepares, a person approves and only then the action happens.",
      summary:
        "Some processes have several steps, and one of them must not happen without someone's approval, such as messaging a customer. You set the steps in order, and the AI cannot skip or swap them: only a jump you declared yourself leaves a step out. Each step is written down, so you can tell what happened and pick up from the right point.",
      scenario:
        "The AI drafts a notice. A person reads it and approves, or asks for changes, and only with approval is it sent. If nobody answers today, the process waits without spending on AI.",
      withoutIt:
        "The message goes out unreviewed, a crash midway leaves everyone unsure of where it stands and retries spend without limit.",
    },
    technical: {
      howItWorks:
        "A workflow declares agent, check, gate and action stages, and state is always recomputed from an append-only log, in memory or Postgres. The reducer requires the gate's approval and the executor checks it again. An outside effect can run more than once after a crash, so the action always receives the same idempotency key.",
    },
    capabilities: [
      {
        title: "Stop and ask",
        description: "The process shows a person what will be done and records their decision.",
        technicalNote: "messagePreviewGate, choiceGate and criticalActionGate.",
      },
      {
        title: "A way out instead of guessing",
        description:
          "If you turn it on, the AI can ask a question or say what blocked it instead of finishing anyway.",
        technicalNote: "outcomes on the stage: needs_decision and blocked_external.",
      },
      {
        title: "Limits on spend and retries",
        description:
          "Past the budget you set or the attempts allowed, the case stops and goes to a person.",
        technicalNote: "paused_budget and needs_intervention.",
      },
      {
        title: "Listens to the outside",
        description:
          "A customer's reply can send the process back to an earlier step, but never skips an approval.",
        technicalNote: "Signals counted once per key.",
      },
      {
        title: "Skip what is not needed",
        description:
          "You can declare that a later step is left out when a case does not need it, and the jump never leaves an action without the approval that guards it.",
        technicalNote: "skip: { to, when }, recorded in the log.",
      },
      {
        title: "History kept",
        description:
          "Every step is recorded, and in Postgres the record is not changed or deleted.",
        technicalNote: "Triggers refuse UPDATE, DELETE and TRUNCATE.",
      },
    ],
    avoidWhen: [
      "Several programs will drive the same process without the queue adapter. They do not coordinate.",
      "You cannot stop every program that touches the runs to change versions. The upgrade cannot be rolled out gradually, and once the new version has written there is no going back to the previous one.",
    ],
    instrument:
      "The AI drafts, an optional step is skipped, the run stops at a person and continues only when they approve, and every step is logged.",
  },
  skills: {
    plain: {
      name: "Manuals for AI agents",
      tagline: "Puts in your project the manual that teaches an AI to use each library.",
      summary:
        "A coding agent, the AI that writes programs, gets things wrong when it does not know the version of the library you use. The kit's libraries come with a manual for the AI, called a skill. One command copies those manuals into your project.",
      scenario:
        "The team updates the e-mail library and runs the install command. The project's manual is now the one for the new version. If the project has the automatic check turned on, it tells whoever forgets.",
      withoutIt:
        "The AI works from memory, uses a function that changed or never existed, and the mistake shows up later.",
    },
    technical: {
      howItWorks:
        "th-skills looks for the skills folder of the installed @tropicalhub packages, copies it to .claude/skills and .agents/skills and marks what it created. It compares content by hash, copies atomically and does not overwrite a folder of yours without --force.",
    },
    capabilities: [
      {
        title: "One command installs them all",
        description: "The manuals of the installed kit libraries reach the project at once.",
        technicalNote: "th-skills install, at the workspace root.",
      },
      {
        title: "Cleans up leftovers",
        description: "The next install removes the manual of a package you took out.",
      },
      {
        title: "Leaves what you wrote alone",
        description:
          "Besides the folders it created, it only updates its own marked block in AGENTS.md and CLAUDE.md, if you have them.",
        technicalNote: "Each one carries a .th-skills.json marker.",
      },
      {
        title: "Says when it is out of date",
        description: "A check fails when the saved manual does not match the installed package.",
        technicalNote: "th-skills check, read only.",
      },
      {
        title: "Checks your own manual",
        description: "A package author validates the manual before publishing.",
        technicalNote: "th-skills validate.",
      },
    ],
    avoidWhen: [],
    instrument:
      "A library updates, the project's copy of its manual is flagged out of date, and one command copies the new one.",
  },
};
