# First use and help: nobody needs to ask whoever built it

An intuitive screen solves the first time. It does not solve "how do I do such a thing", "why did this number come out like that" or "where did that go". And whoever answers for the system is not always who built it. Every app used daily, internal or sold, ships with four pieces: a screen that explains itself, first use, first steps by role and in-app help. Decide at the start which ones go in and record it in the project's `AGENTS.md` and `ROADMAP.md`.

## 1. The screen explains itself

This applies to every screen, before thinking about a tutorial.

- **The name states the person's task,** not the system's table. The button says what happens on click. A dangerous action says what is lost.
- **The empty screen states the next step** and carries the action inside it.
- **Nothing blocked without a reason:** a disabled option says why (no permission, missing data, depends on something else) and, when there is one, what unlocks it.
- **A refusal states the way out:** each error says what to do, on the right field.
- **No feature available only by shortcut, hover or right-click.** Shortcuts and context menus speed up something that already has a visible path.
- **A calculated number shows the calculation:** balance, total and projection open the detail of where they came from (which entries, which rule).
- **A business term is the same everywhere.** The same thing never has two names on two screens.

### The "i": one term, explained where it appears

- **When:** a term the person may not know and that changes their choice (types to pick from, a rule, a status, a calculated number). A better name comes first: if renaming the label solves it, there is no "i".
- **When not:** the obvious, a whole section, or text every person has to read to get it right, which stays visible as the field's hint. Two or three per screen; an "i" on every field is noise, and the screen needs better names.
- **It opens on click, never only on hover,** so touch and keyboard reach it. It is a button right after the term, with an `aria-label` that asks the question ("O que é cada tipo?") and a target of at least 32 px (44 px on touch). Esc closes only the "i", not the dialog around it; a click outside closes it too.
- **What it says:** one to three short sentences, or one line per option with the same icon the option has on screen. What it is and what happens when chosen, with an everyday example, no jargon. Anything longer is an article in the in-app help.
- **One primitive for the whole app** (`Info`), on the native `popover`, and one source for the text: the article that explains the same term reuses it.

## 2. First use (welcome)

- **Only when it sets up something real:** questions whose answers change the app (what to be called, photo, theme, sounds, which notifications to receive). If there is nothing to choose, there is no welcome; the person lands straight in the work.
- **One question per step,** with the recommended value already selected. Each answer is saved right away. The person can skip one or skip all, and everything can be changed later in settings; the last step says where.
- **It appears once per person,** on any device. Finished in one tab, it disappears from the others.
- **It ends in the work:** the first thing the person has to do, already open, or the home screen.
- **Testing and automation** mark test accounts as already welcomed, so first use does not cover the screens being tested.

## 3. First steps by role

The goal is to teach by doing, not with a balloon tour.

- **A short list of real actions,** 3 to 6, chosen by the person's role: those who execute learn to pick up and finish their own work, those who coordinate learn to create and distribute, those who administer learn to invite and configure.
- **It sits on the home screen,** after first use, in a discreet card with a count of what is left.
- **Each item checks itself off** when the person does the real action, wherever they do it (the system sees the event). Nobody checks it by hand, and checking without doing does not exist.
- **Each item has a "me mostre" (show me):** it goes to the right screen and highlights, for a few seconds, the place to click, without blocking the screen, without dimming the rest and without preventing the person from doing something else.
- **The highlight disappears as soon as it has done its job:** it goes away when the person uses what it points at (click, tap, Enter or space) and when any layer opens over the target (dialog, side panel, menu, search). It is never drawn over another layer, nor pulsing over the panel the click itself opened, pointing at an empty place: a highlight that continues after the action looks like a defect and takes attention away from what just opened. In practice, the primitive listens for use on the target itself and checks every frame whether what is painted at the center of the target is still the target; covered for a few frames in a row, it leaves with the same fade as its natural end (a fixed bar passing over it during scrolling does not count). On delivery, prove it by clicking the target and opening a layer over it: the highlight must not be in the next screenshot.
- **The whole list can be dismissed.** It disappears on its own when finished, with a short closing, and does not come back.
- **What was done before the list appeared** (the person had already created a task) comes already checked.
- **Live:** checked in one tab, it shows as checked in the others.
- **Never a balloon tour in a mandatory sequence,** nor a dimmed screen that only allows clicking where the script says.

## 4. In-app help

- **One short article per subject,** written for the user: what it is, how to do it (steps with the names on screen), the rules that explain a number or a refusal, and common questions. No internal names, no code, no story of how it was built.
- **It opens from each screen:** a discreet help button in the header opens that subject's article beside it, in a panel, without leaving what the person was doing. In an app with one main screen, a single "Ajuda" item in the sidebar is enough. On a desktop app, F1 opens it too.
- **It is found by search:** global search (Ctrl+K) finds articles by subject and by questions in the person's own language, in addition to records.
- **Only what the person can do:** the article hides the step their role does not allow, or says who can do it.
- **The article is born and changes in the same commit** as the screen or rule it explains. Write this as a rule in the project's `AGENTS.md`, like the `ROADMAP.md`. Outdated help misleads more than no help.
- **The articles are also the manual of whoever answers for the system:** the same source answers the user's question and the supporter's.

## 5. What's new and questions

- **What's new:** when something the person already knew how to do changes (a button moved, a rule changed), whoever opens the app sees once a short notice of what changed and where, with a link to the article. An internal change nobody notices does not become news.
- **Question with context:** "Tenho uma dúvida" (I have a question) in the person's menu sends the question along with the screen they were on, the open record and their role, without asking them to explain where they were. Whoever answers sees it all together. A recurring question becomes a new article or a screen adjustment, and the ROADMAP records it.

## Verification

- **A new person in each role:** completes the first steps without asking anyone and without reading anything outside the app.
- **Each new screen:** has an article, or a written reason not to, and the help button leads to it.
- **Search:** finds the article through a common question.
- **Each "i":** opens by click, by touch and by keyboard, closes with Esc without closing the dialog, and does not leave the screen in the smallest window.
- **The other tabs:** first use and first steps disappear from them when finished in a single one.

Help made outdated by the commit's change is **must-fix**. A new screen without an article is **should-fix**.
