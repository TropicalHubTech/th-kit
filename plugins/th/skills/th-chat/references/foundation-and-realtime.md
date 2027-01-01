# Foundation and real time: what data and API must provide

Read before creating the data model, the API, or the chat client. Without this the screen cannot meet the other references. Chat is born on a declarative foundation (`th-core-capabilities`, including `ai-and-assistants.md`): assistant, tool, labels, and result component are declarations.

## 1. Model

- **Conversation:** owner, participants, title, source record, assistant and its version, state (idle, working, waiting on the person, failed), pinned, archived.
- **Message:** id created on the client, sequence assigned by the server, author, state (queued, sending, accepted, generating, ready, stopped, failed), version (which replaces which), timestamp.
- **Message parts,** in order: text, context (record reference), attachment, tool call (label key, state, start, end, typed result), proposal, source. The screen renders parts, never parses text to find a card.
- **Proposal:** before and after, record version it was based on, state, validity, who decided and when.
- **Work outside the conversation:** the part stores only the record reference; the state comes from the record, through the same channel that feeds its own screen, and the record stores the source conversation. The end generates a new turn, exactly once.
- **Learned rule:** text, scope, author, origin, on or off; the answer records which ones it used. **Handoff between agents:** event with origin, destination, and what went along; each message stores the agent that wrote it.
- **Per person and conversation:** draft, last read, queue.

Order is the server's sequence, never the client's clock. What is on the client and not yet accepted stays at the end.

## 2. API

- **Send is idempotent by client id:** repeating returns the same message, with no second response and no second charge.
- **The turn runs on the server, detached from the connection.** Closing the tab, reloading, or switching screens does not cancel. **Stop is its own route,** with the turn id (a late request does not stop the following turn), and keeps what has already come out.
- **Queue:** create, edit, remove, reorder if supported, "enviar agora" (send now). Whether something is held is a state of each message, not of the queue: a new one can wait its turn beside held ones.
- **Proposal decision:** proposal id plus the signature of the content shown; checks permission and record version at that moment; repeating does not apply again. The server only executes what it proposed and stored itself: an approval assembled by the client, or present in the history the client resends, does not count.
- **Paginated history,** newest to oldest, with a cursor; search returns the position to open at the message. Attachments, authors, and chips of the page come in one query each, never one per message.
- **Errors with a code** (`model_unavailable`, `limit_reached`, `forbidden`, `stale_record`, `interrupted`), with what was charged and what took effect. The screen picks the text by the code. A tool error is replaced with a safe message before going to the screen and to the model, which would repeat it.
- **Permission on the server, on every read:** conversation, attachment, tool result, source, and chip, including on the live channel.

## 3. Events and resuming

- Events with a **per-conversation sequence number:** turn started, text appended, tool started and finished, proposal created and changed, turn finished (state and error), queue changed, conversation changed, read.
- **Reconnecting asks from the last number seen** and receives what was missed; if that is not possible, it receives the current snapshot. Applying the same event twice duplicates nothing.
- Opening a conversation in progress brings the text already generated and continues from there, without replaying from zero on screen.
- **All tabs and devices** of the same person receive the same events.
- Text is grouped into short batches (30 to 100 ms) before going out, and written to the database at intervals, so a restart does not lose the answer.
- A server restart with an open turn marks the turn as interrupted; nothing stays working forever.

## 4. Stability and performance

- **The key for everything is the id:** message, part, attachment. The sent message keeps the same node when the server confirms.
- **Only the message in progress redraws.** Every signal from the agent redraws the screen, so a finished message is drawn once and left alone: it receives only simple values and stable functions, never the whole conversation object, and inside the growing one only the last block. Typing in the composer does not redraw the transcript.
- **Code highlighting** and charts load on demand and run when the block closes.
- **Long conversations:** list virtualization, `content-visibility`, and loading by pages were compared. **Pages plus `content-visibility: auto`** on old turns: virtualizing breaks the browser's find, text selection, and the screen reader, and variable height makes scrolling jump. Fetch the last 30 turns, load more on scrolling up with the position anchored, and virtualize only if the measurement with 500 messages fails.
- **Targets measured on the app,** with 500 messages and CPU 4× slower: key in the composer to letter in under 50 ms, INP up to 200 ms, opening a conversation without a jump, zero replaced elements in what did not change.

## 5. Testing

The model provider has a scriptable fake version (text in chunks, tool, proposal, mid-way failure, delay), used in tests and in the simulator. Automated tests only for rules: a repeated send does not duplicate, resuming neither loses nor repeats, stop keeps the partial output, a repeated decision applies once, a changed record refuses the proposal, and nobody reads a conversation or chip without permission.
