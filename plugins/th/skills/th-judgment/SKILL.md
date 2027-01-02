---
name: th-judgment
description: Judgment of use, performance and beauty by another agent, the `judge`, before a delivery counts as done - who judges, what they receive, what to measure before and after, the accepted limits, how to use the thing as the person will, how to judge the screen (the 25 visual refinement rules, one by one, on desktop, tablet and phone), what fails and what does not, all proportional to the size of the change (swapped text does not go through the measurement of a new screen). Includes the line a project uses to declare its own limits. Use when finishing a feature or fix in any project, when judging another agent's work, and when asked to judge, evaluate or approve the use, performance or beauty of what was done. Do not use on documentation-only or test-only changes.
---

# Judgment before done

Whoever made the change is already convinced that it is good. So another agent approves it, one that measures and looks without knowing what the author concluded. Without approval, the delivery is not done.

Judgment comes last, with tests, lint and build green and, for new visuals, after the `designer`. It replaces none of them.

## 1. Pick the size

The largest size the change reaches applies. When in doubt between two, take the larger.

| Size | What it is | Who judges | Performance | Beauty | Use |
|---|---|---|---|---|---|
| None | Documentation, test, comment, internal tool: nothing that runs for the people who use it | Nobody; say so in one line | | | |
| Small | Text, color, spacing or a targeted fix, with nothing from the list below | The `refuter`, in the same pass as the review | Checks in the diff that nothing from the list below got in; does not measure | Before and after of the touched section, at the tightest width; light and dark only if the color changed | The touched action, once, to the end |
| Medium | An existing screen gains or changes a part; or the change brings something from the list below | One `judge`, for the three subjects | Measures the touched screens and routes, before and after | The touched screens, with the states that changed, at every width, theme and language the app has, and the table of the 25 rules | Every flow the change touches |
| Large | New screen, redesign, or a foundation that every screen uses (frame, tokens, fonts, package bundling) | Two `judge` calls: one measures, the other looks and uses | Everything in section 3; for a foundation, also the most used screens | The whole screen, with every state in the `designer` matrix, and the table of the 25 rules | Every flow, as each kind of person who has access |

**These raise the change to medium:** a dependency, font, image or icon set; a new request to the server; a new or changed query; a loop over a list that grows; animation; anything that runs on every screen or on every keystroke, scroll or event.

**A change with no screen** goes through performance and use: whoever calls it is the person. **A visual-only change**, with nothing from the list, goes through beauty only.

## 2. Call the judge

- **The `judge` agent,** in a new call that neither wrote nor designed anything in the delivery; for two judges, two calls. Never a fork, which inherits your conversation. Without that agent in the environment: `general-purpose`, with this skill by name. Not the `designer`, which is made to build.
- **Hand over:** the goal in the words of the person who asked; the size you picked; the branch and the "before" commit; the app running, with its address and how to sign in; the images; the project's limits and measurement command; this skill by name.
- **Do not hand over** your conclusion, your numbers or your defense of the choices: whoever receives a ready-made hypothesis tends to confirm it.
- **The request adds, never narrows.** A list of what to look at tells the judge what the author thought of, and the defect is usually in what nobody thought of. The judge checks the whole list of this skill even when the request names three things, and a judgment that only answers the request counts as not done.
- **Every reason at once.** The judge goes through the whole list even after finding something that rejects: a defect kept for the next round costs another round.
- Test or local environment only. The judge does not edit files, does not commit, and shuts down whatever it started.
- The environment cannot open a subagent? Ask the person for a new session to judge. Never approve your own work.

## 3. Performance: measure

Measure before and after on the same machine, with the same data and in real volume. "Before" is the earlier commit, running from another folder (`git worktree`). Use the production build of the app, not the development one. Take at least 3 measurements on each side, or 5 for a gesture; the median counts, and a difference smaller than the variation between measurements is a tie. Nothing heavy runs at the same time, not even the other judgment.

| What the change touches | What to measure | Limit, if the project has none of its own |
|---|---|---|
| Opening the screen | Time until the main content appears (LCP) and until the new piece appears, on a simulated phone, slow 4G (1.6 Mbps, 150 ms) and a 4 times slower processor | 2.5 s |
| What the screen downloads | KB transferred, with JavaScript and images listed separately | Grows only by what the new piece needs; image up to twice the displayed size, in a lightweight format |
| Content that arrives later | Layout shift (CLS), including below the fold | 0.1, target 0 |
| Tap, key, filter, drag | Time until the screen responds to the gestures the change touches (INP), with a 4 times slower processor | 200 ms |
| Animation, scrolling | Dropped frames, with a 4 times slower processor | No visible stutter |
| Route, query, job | Median and p95 of the response; number of queries | Does not get worse; queries do not grow with the size of the list |

The project's measurement command comes first. Without one, Lighthouse applies that phone and that network:

```bash
bunx lighthouse <url> --only-categories=performance --throttling-method=devtools --output=json --output-path=<folder>/after-1.json --chrome-flags="--headless=new"
```

Without `--throttling-method=devtools` it only estimates the slow network, and the local app opens so fast that the layout shift does not show up. Screen behind a login: `--extra-headers=<file.json>` with the cookie of a test account. In a container, point to Chrome with `CHROME_PATH` and add `--no-sandbox`. Lighthouse does not measure gestures and can miss a shift that only appears at another width: for INP, stutter and CLS, use Playwright with the same network and the same processor. How to fix what fails: `th-ui-screens/references/perceived-speed.md`.

## 4. Beauty: look

Read the screen skills again, do not judge from memory: `th-ui-screens` and only the references for what changed, `th-2027` on a Tropical Hub app or site (on a client app, the client's design system) and the one for the type of screen (`th-sidebar`, `th-dashboard`, `th-chat`). Open the app and take your own screenshots; the ones that came with the request are a starting point. Use real or long data.

Widths: desktop (1280 or 1440), tablet (768 or 820) and phone (375 or 390), light and dark, and 320 px to find clipping. `th-ui-screens/scripts/screens.ts` captures all three at once and counts radii, spacings and weights. At each one, compare the page's `scrollWidth` with the window: the phone screenshot cuts off whatever overflowed and hides the horizontal scroll. Also run the animations the screen already had, with the new piece in the middle.

**Before reading the request in detail,** open each screen as the person who will use it and write three lines: what you notice first, what is missing, what feels cold or unfinished. They go in the verdict as written, each with its answer.

**Run the count and paste what it says.** `screens.ts` names every known brand with no logo beside it, counts cards with nothing but text, and ends with an error when a brand is missing. Every panel and dialog a screen opens goes in the run (`"/clients/1 > Connect"`, or `"/tickets/1 > Details > Calls"`), and a button the script says it did not find is a panel nobody saw. It goes in because a logo on the card does not excuse the panel it opens. Give the project's own brands with `--brand`. It also points at errors of the page, accessibility (with `axe-core` in the folder), focus with no mark, controls with something painted over them, small touch targets, a corner that does not follow the one around it, cut text, a control cut by what holds it, and what goes sideways when a panel opens. Each line gets an answer: fixed, or why it is right. A judgment without this output is not done.

**Go through what happens in between.** A defect hides in the seconds between two finished states, where nobody takes a screenshot. In each flow the change touches, record the frames (`th-ui-screens/scripts/frames.ts`) and look at:

1. **Waiting:** run `th-ui-screens/scripts/hold.ts` on every button that sends something (`"/clients/1 > Connect > Save" --fill="Name=Shop"`) and paste what it says. It holds the answer, refuses it twice and lets nothing reach the server. Everything that looks enabled does something when pressed; what does nothing looks disabled.
2. **Somebody else acts:** with the person in the middle of writing or choosing, another person, a client or an agent sends, changes or closes the same thing. Nothing typed is lost, nothing moves under the finger, every button is still visible.
3. **It fails, and the second try fails too:** the message is next to what failed, and the button stays where it was.
4. **The first second after it works:** nothing overlaps while it opens, and the focus lands where the person goes on.

Look at the whole screen, not just the touched part, and answer with what you see in each screenshot:

1. Does the eye go first to what matters most? Can you tell within seconds what to do there?
2. Are alignment, breathing room, typography and color right when measured, not just at a glance?
3. Does it hold up with a long name, a full list, empty, error and a narrow screen?
4. Does it look made for this product, at the level of its best screen, or would it fit any app?
5. Does the motion help understanding and end smoothly?
6. Is every new piece of text true and part of the request? Put the thing in each state (worked, failed, not found, empty, one, many) and read the same sentence again: what failed is never told as done.
7. Does it show care, or is it all text in equal boxes? Return the list of the "Care" section of `visual-refinement.md`, starting with every known brand named on the screen and whether its logo is there.
8. In a list of results, can you tell what worked from what did not with the words covered? Each outcome has a shape of its own, and not only another sentence.

**The 25 rules, one by one.** For a medium or large change, read `th-ui-screens/references/visual-refinement.md` and return the table `rule | desktop | tablet | phone | what was seen`, with all 25 rows in the numbering used there, each with a measured number or a screenshot. For a small one, only the rules that the touched section affects. A rule that does not apply says why; a row without proof counts as not checked. The text of the rules lives only in that file.

## 5. Use: do it as the person

Beautiful and fast is not enough: it has to work and be easy. Sign in as each kind of person who has access, start where they start, and finish the task without reading the code or the explanation of the author.

1. **Does it do what was asked?** Write the request as a list, in the words of the person who asked, and prove each item with what you did and what you saw. An item only half there rejects.
2. **How much work does it take?** Count clicks, fields and decisions from the start to the end. Each one the app could do by itself, or fill in, is a reason to say so. Nobody has to remember something from another screen.
3. **Does a person who never saw it understand?** Every button says what will happen, no internal name shows, and every word is spelled right, accents included. Read all the text aloud.
4. **Does it forgive?** Press twice quickly, go back, reload in the middle, close and open again, lose the network, paste something too long, leave empty. Nothing is duplicated, nothing typed is lost, and the way out is on the same screen.
5. **Does it work without a mouse?** Do the main task only with the keyboard, and then with text at 200%. The order makes sense, the focus is always seen, and Esc closes what opened.
6. **Does each person see only what is theirs?** With the access of somebody who may not, the button is not there, and the address and the request typed directly are refused.
7. **Does it survive two at once?** Two windows, two people, the same thing: each one sees the change of the other, and the last one does not erase the first without a warning.

## 6. Verdict

It is **approved** or **rejected**, one per subject; there is no "approved with reservations". Each reason for rejection states where it is, the proof (number or screenshot), the rule or limit broken and what needs to change. With it go the numbers (before, after, limit), what was left unchecked and, separately, what is not a reason for rejection.

**Rejects:**

- an item of the request that is missing, half done or not proven; something typed that is lost, something sent twice, access that leaks;
- an error of the page, or a failure of accessibility at level A or AA, that the count points at and nobody explained;
- a number above the limit, or worse than before beyond the variation and with no gain that justifies it, except the old defect described below;
- a broken rule from the design skills, including any of the 25, except when the project's brand asks for the opposite; a missing state, something clipped, misaligned, unreadable or flickering;
- screen text that states something nobody asked for and that cannot be proven;
- a screen that got worse than the previous one;
- on a new screen or redesign, a result that is correct but generic or cold: say which part and what it lacks;
- a control that looks enabled and does nothing, or that answers the press without being seen;
- a known brand shown only in text, or with a generic glyph, while its official logo exists;
- a measurement, screenshot or row of the 25-rule table that the size requires and was not done, tablet included.

**Does not reject:**

- taste with no broken rule and no harm you can point to in the screenshot;
- a defect that already existed and that the change did not make worse, on a small or medium change: report it separately, with the number, for the author to fix if it fits the scope or to tell the person. On a new screen or redesign, it rejects;
- an idea for later.

**Rejected:** fix it and send the final version back to whoever rejected it, who checks the reasons and what the fix touched. Ask for a full judgment again only if the fix changed the structure of the screen or the path of the data. On the third rejection for the same reason, stop and take to the person what was tried and the options. An author who disagrees answers with proof, and the judge decides; neither of them changes the limit to pass.

**The judge is wrong too.** When somebody finds a defect in something approved, fixing the screen is half of the work. In the same delivery:

1. Say why it passed: no rule, a rule nobody checked, or a request that looked elsewhere.
2. Turn it into a check that fails: in a script when it can be counted, in the questions of this skill when it cannot. One more sentence in a rule that already existed changes nothing.
3. Prove it: a new judge, without being told what to find, looks at the version that had passed. It has to reject it for that reason. If it does not, go back to step 2.

**Changed this skill or the agent?** Call it on a version with known defects, without telling it there are any, and count how many came back. The number goes in the pull request; what it missed is the next improvement.

## 7. On delivery

State the size you picked, the verdict for each subject, the numbers (before, after, limit), what was rejected and how it was fixed, and show the images of the final version on desktop, tablet and phone. On a redesign, also show the "before", with the same screen and the same data, and say what barely changed. State what could not be measured or seen, with the reason. Without approval, say it is not done.

## 8. A project's limits

Judgment applies to every project that receives the Tropical Hub rules, without writing anything in it. A project without the TH Kit copy, or with its own measurement command or limit, declares it in `AGENTS.md`, outside the TH Kit block:

```markdown
- **Judgment:** no feature or fix is done until another agent approves its use, performance and beauty through the `th-judgment` skill. Measure: `<command>`. Own limits: `<screen or route and number>`.
```

Without a command or limit of its own, remove those sentences and the ones in section 3 apply. The project's limit beats the one here, and only the person loosens it.
