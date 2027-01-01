# Chat visual direction

Read before designing or redesigning. The method (reference words, tokens, checking for what looks like a template) is in `th-ui-screens/references/visual-direction.md`; here is what changes in a conversation. Project tokens rule; the numbers below are the starting point.

## 1. What makes a chat look good

A good-looking chat looks like **a good document with a good writing box**. The content is the design; the interface almost disappears.

- **One column, lots of breathing room, no surplus boxes.** Hierarchy comes from the space between turns and the shape of the request, not from borders. Column up to 46rem and a rhythm of 12, 24, and 40 px (`anatomy.md`).
- **Type is the main finish:** 16 px with line height 1.6 on the page, regular weight, rare bold, small headings (18, 16, 15) with more space above (24 px) than below (8 px).
- **One accent color, in few places:** send button, focus, link, the signal that the person is being waited on. Everything else is neutral. Status color only where there is status.
- **Three surfaces, no more:** the conversation background; one step above for the request, the code block, and the tool box; and the elevated one, for the composer, the menu, and the decision card. A soft shadow only on the elevated one.
- **Radii as a family, from the app tokens:** the app's largest surface radius on the composer and the bubble, the card radius on cards and code, the button radius on rows, buttons, and chips. Two of them may be the same; a new value just for the chat, never. An app without radius tokens starts at 16, 12, and 8 px. The inner radius is the outer one minus the padding.
- **The composer is the best-finished piece on the screen:** 1 px border, 12 to 16 px padding, light shadow, a send button that is round or a rounded square, 32 px (44 px target on touch), which only gets color when there is something to send.
- **A single alignment:** answer text, step title, card, and composer start on the same vertical line; whatever is wider than the column sticks out equally on both sides.
- **Icons from a single set,** thin, 16 or 20 px, where they say something.

## 2. What makes it look generic or ugly

| Sign | Instead |
|---|---|
| Purple gradient, glow, sparkles, animated border to say "IA" (AI) | the name, a small constant sign, and the content |
| Bubbles on both sides, with avatar and time on each | request in a discreet bubble, unboxed answer |
| The conversation inside a card inside another, with borders | column directly on the background |
| Text edge to edge on a wide screen | 46rem column |
| Everything the same size and crammed together | the spacing scale in `anatomy.md` |
| Huge greeting with four identical cards | one line and up to 4 real suggestions as chips or rows |
| Button bar on every message, emojis, badges | actions on the last turn, the rest on hover |
| JSON, tool name, identifier | app component and a label in Brazilian Portuguese |
| Heavy header with avatar, subtitle, and model | one line with title and at most four buttons |
| Three dots bouncing forever | what it is doing, and for how long |
| Background color on the answer or colors per participant | neutral |

## 3. Motion

- **Sent message:** enters with opacity and 6 px from bottom to top, in 180 ms, decelerating. Only the one arriving; opening a conversation animates nothing.
- **Answer:** text appears without a heavy blinking cursor; if there is a progress mark, it is a quiet dot at the end. A new word may fade in over up to 120 ms, never slide.
- **Card and tool line:** open in height and opacity, 200 ms; the live label swaps with a 120 ms fade in the same place.
- **Composer:** grows without delay (height follows typing with no transition); from center to bottom in the first conversation, 250 ms.
- **Send and stop button:** one icon fades into the other in the same box.
- Nothing looping over text; with reduced motion, opacity only.

## 4. Light and dark

- The two are born together, through tokens. In dark, surfaces get **lighter** as they rise, shadow barely counts and the thin border takes over; the background is not pure black and the text not pure white.
- Code highlighting with a theme for each mode, with no dark block shouting on the light screen.
- Text contrast 4.5:1, including muted text; field border and focus 3:1.

## 5. Before approving the design

- Capture an empty conversation, a short one, a long one with code and table, one working with tools, and one with a proposal, in both themes, on the page, in the panel, and at 375 px.
- Blur the capture: do only the requests, the pending decision, and the composer show? If boxes and icons compete, remove them.
- Compare with the rest of the app: type, radius, color, and button are the same. A chat that looks like another product is wrong.
