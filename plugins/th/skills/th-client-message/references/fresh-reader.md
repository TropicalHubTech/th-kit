# The reader's perspective and the fresh reader

Whoever investigated cannot reread as someone who did not: they fill the gaps without noticing. So the message is planned from the recipient's point of view and tested by an agent that has never seen the case.

## 1. Before drafting: four questions

Answer them for yourself, one line each. The answers do not go into the message or the chat.

1. **What does the person already know?** What they wrote, what we already replied, what they see on screen. This is not repeated.
2. **What do they need to know to act or to feel at ease?** Only this is the message.
3. **What should they not know?** Internal motive, our constraint, doubt among ourselves, another client's data, what was considered and discarded.
4. **What will they infer?** From what is written and what is missing: "já está em produção?" (is it in production already?), "o erro foi meu?" (was it my mistake?), "vou ter de refazer?" (will I have to redo it?), "tem mais pedido errado?" (are more orders wrong?), "quando?" (when?). A predictable wrong inference is corrected in the text, with the fact.

**Private by default.** What helped you write is not what you write. Context, motive, constraint, and deliberation go in only when they change what the person understands or does. Omitting does not authorize misleading: if the omission leads to a false conclusion that harms them, state the fact at screen level. When the omitted fact is a commercial decision or a risk to the client, whoever is running the session decides before it is sent.

## 2. Fresh reader

**When:** every message with a cause, test instructions, a question that decides something, or more than one paragraph. A short reply of one or two sentences is exempt.

**Who:** a `general-purpose` agent on `model: "haiku"`, **new in every round**. One that has already read a version is no longer useful. Environment without subagents: ask the questions below in a clean session; without that, tell whoever is running the session that the test was not done.

**What it receives:** the earlier conversation the person actually saw, who they are in one line (role and what they use day to day), and the draft. **What it does not receive:** the investigation, the intent of the message, what you fear is confusing, or earlier rounds. Explaining the case ruins the test. It only reads and answers, without opening files or rewriting.

**What it answers**, in the person's place:
1. In its own words, what happened and where things stand.
2. What it is expected to do now, step by step, and what it would reply.
3. What it concluded that is not written.
4. What was ambiguous, unexplained, or used a word it would not use.
5. What seemed like an excuse, a demand, behind-the-scenes talk, or robot text.
6. What could be removed without being missed.

In answers 4 to 6, ask for at most two points each, from most to least serious, and say that "nothing" is a valid answer. Without that limit it invents criticism even of good text, and the cycle never ends.

**How to judge:** compare answers 1 to 3 with the four questions in section 1. Also check numbers, names, and dates: if it merged data from one record with another's, the text allowed it. Understanding it differently, inferring wrongly, or not knowing what to do is a defect in the text, even if the sentence seems clear to you. Answers 4 to 6 are opinion: accept only what respects the rules of this skill. The reader knows neither the facts nor the prohibitions, so its suggestion to add a deadline, technical detail, greeting, or internal name is rejected.

## 3. Shorten

1. **Clarity first:** fix and test with a fresh reader until it understands the situation, the action, and the implication without asking anything.
2. **Then length:** cut what no answer used and test again with another reader.
3. **Stop** when the next cut would remove meaning, completeness, or naturalness. Telegraphic is also a defect: the message still sounds like a person.

A ceiling of three rounds in total. If the third still shows a misunderstanding, the problem is usually content (a fact or decision is missing), not wording: take the question to whoever is running the session.

When you open the message, one line in the chat says how many rounds there were and what the reader made you change. The message text stays out of the chat.
