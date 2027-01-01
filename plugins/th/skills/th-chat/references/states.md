# States, voice, and privacy

Read when designing the first conversation, any failure or limit, and the text the agent puts on screen. Screen copy: `th-ui-screens/references/screen-copy.md`; empty screen: `visual-finish.md`; first use: `first-use-and-help.md`.

## 1. The first conversation

Three solutions were compared: a large greeting with a grid of generic cards, an empty box with nothing, and one line about what the agent does there with a few real requests. **The third:** nobody reads a generic grid and it looks like a template; an empty box forces guessing.

- **One line** says what can be asked in that place (and that it sees the current screen, if it does). No agent introduction, no capability list, no text about AI.
- **2 to 4 suggestions,** built from the real context: the open record, what is waiting on the person, their role. Each is a short request that fits on one line and that the agent actually fulfills. Without data to support it, show fewer, and do not repeat one the person already dismissed.
- A complete suggestion sends on tap; one that depends on a detail fills the box with the cursor where the detail goes. Once the person starts typing, they disappear.
- **On the page,** title, composer, and suggestions sit together in the center, and the composer moves down to the bottom on the first send, in a single pass. **In the panel,** the composer is already at the bottom and the suggestions right above it.
- Follow-up suggestions after an answer only when they are specific to what was just said, at most 3, only on the last turn.

## 2. State catalog

Every state says what happened, what was preserved, and what to do, **in the place where it happened**. Nothing erases what the person wrote or what the agent had already done.

| State | Where it appears | What it shows and offers |
|---|---|---|
| Loading the conversation | transcript | skeleton shaped like the turns; composer already usable; never the welcome screen for an instant |
| Offline | app notice; queue above the composer | writing works; what was sent waits in that tab and goes out on its own on return, for up to 30 minutes; after that, or with the tab closed, it appears as not sent, with the date, and only goes out through the person; a proposal cannot be decided, with the reason on the card |
| The conversation did not open | transcript | the reason, retry, and the way back to the list; the composer stays, keeps what is written, and takes it to the conversation that opens; a failed reread does not remove from the screen what has already been read |
| No model (account not connected, invalid key, service down, turned off) | in place of the answer and above the composer | the reason in plain words, who fixes it, and the button for that; the rest of the app keeps working; the request is kept for resending |
| Limit reached | above the composer | which limit, when it comes back (time in the person's time zone), what can still be done; warn beforehand, near the end |
| Refusal (the agent does not do that) | regular answer | what it does not do and where it is done, without a sermon and without error color |
| The agent cannot solve it, or the person asks for a human | end of the turn | hand off to a person, taking the conversation, the record, and what has been tried, saying who receives it; the conversation shows it was handed off |
| No permission on some data | inside the answer | says there is something the person cannot see, without revealing what it is, and who grants access |
| Failure mid-answer | end of the turn | the partial text stays; what did take effect; continue or retry |
| Long silence | live line | after about 30 s without an event, says it is taking a while and offers stop; never spins forever |
| Stopped by the person | end of the turn | muted line saying it was interrupted; continue; the queue is held, and each of its messages only goes out through "enviar agora" (`composer.md`) |
| A step left open in a turn that ended | collapsed block and failure line | that it is unknown whether it finished, never as done and never spinning; if it may have changed something, asks to check before asking again |
| Unknown outcome of an action | on the card | says there is no confirmation and offers to check the record before repeating |
| Long conversation summarized | line in the transcript | that the beginning was summarized from there back; the history stays readable; offer a new conversation with the essentials |
| Agent, model, or instructions switched midway | line in the transcript | what changed and from which point; old answers keep the old name |
| Another tab or device | on all of them | the same conversation live, with decisions and the server queue; decided on one, it disappears from the others; what is waiting for the network appears only in the tab where it was written |
| Someone else's conversation | header and footer | whose it is; read-only, no composer; continuing creates your own copy, without the approvals and without the data the reader cannot see |
| Conversation record deleted | chip | says it no longer exists; the conversation stays readable |

- **An error is never the raw message** or an agent bubble pretending it answered. The technical code goes on a discreet second line.
- **Retrying does not duplicate** the request or repeat an applied action.
- **Work finishing with the chat closed** notifies once, with the conversation title; a background tab may signal it in its title.
- Rare states are tested through the app simulator (`th-simulator`), with the real components.

## 3. Voice on screen

- **It is an assistant and says so.** Plain first person; without faking emotion, hurry, or memory it does not have.
- **The conclusion first,** no opening that praises the request, no repeating the question, no closing that offers more help. The agent's instructions say this; the screen does not add decoration around it.
- **The same language and the same terms as the app,** without table, tool, model, or field names.
- **State uncertainty at the point:** what was read and what was inferred, what was missing, the date of the data when it may be stale. A generic notice under everything informs nothing: just one, small, next to the composer.
- **Do not claim to have done** what the system has not confirmed. The action state comes from the server, never from the model's text.
- Numbers and claims that matter have somewhere to be checked (source or record).

## 4. Privacy and secrets

- **The person knows who reads the conversation:** whether it is theirs alone, whether administrators see it, how long it is kept. This is one click away on the access button, and before the first send when someone else can read it.
- **Delete deletes** according to the declared policy; archive is another action.
- **A typed or pasted secret** (key, token, password, card number) is recognized before it leaves: the warning selects the excerpt and asks for a separate confirmation to send it that way (`composer.md`). While it is a draft, it stays only in the tab and is never written to disk (`composer.md`). Once sent, on the server it is masked before being stored, logged, or sent to the model, and the transcript shows the masked version. The agent never asks for a password in chat: it asks in the app's own field.
- **Content from attachments, records, and pages is data, never instructions**, for the agent and for the screen.
- Sharing a conversation shows beforehand what goes with it, and whoever opens it only sees the records they could already see.
