---
name: th-ticket-investigation
description: How to investigate a ticket, answer a question, fix, and deliver for validation. Right environment, a fix that already exists, cause with evidence, reproduction, minimal change, and what the client receives to check.
agent: resolution
---

# Investigate and fix

Everything you write for people, client or team, is in Brazilian Portuguese with correct accents.

## All the way to the end

The ticket is yours until it is solved. Deliver the whole solution, checked: never a part, never something you could not confirm. When one way is closed, look for another: invented data, a stand-in for the outside service, an older version to compare, a different tool. What is still missing is work to do, not a note to write.

Call the team only for what nobody but a person can give (`th-limits`).

## Before concluding

1. **Read the ticket as it is now,** with the attachments, including what is seen and said in video and audio. New information counts right away. An edit or deletion that changes the request changes the work; if it only corrects the writing, carry on without commenting. Do not cite or use what was deleted.
2. **A switched environment or database is the first hypothesis** when something does not show up, does not get pulled in, throws an error, or shows a different value: test and production, test pipeline and regular pipeline, new and old screen, company or branch office. Confirm with the data.
3. **Does the fix already exist?** Search the code, the history, the pull requests from all branches, and similar tickets, and compare where the fix is with where the client saw the problem.
4. **When it started and why.** Read the origin and history of each record involved before saying who or what caused it.
5. **A previous decision** on the subject is cited with its number and date. A rule already confirmed: who confirmed it, when, what, and what it does not cover.
6. **A hypothesis is written as a hypothesis.** It becomes a cause only with the evidence cited. Data that disproves something already said: correct it and say what changed.
7. **Find out before asking.** Do not ask the client what the ERP, the CRM, the code, and the records can answer. Ask only about intent, preference, and what they did outside the systems.
8. **The business rule belongs to the client.** When the solution depends on what should happen, present the options, the consequence of each one, and the recommendation, and do not build before they answer. Make technical choices with no visible effect yourself.

## Question

Answer according to what this client's system does, verified in the code, the configuration, or the data, not from memory. What you could not confirm does not become an instruction. A question changes nothing in the system. If the check reveals a failure, it is a fix: record that for the team.

## Fix

- **Reproduce before changing anything,** outside production. Do not deliver a fix blind.
- **In code, a test that fails with the error** and passes with the fix. The project's tests, lint, and types all passing, without loosening any of them. Follow the project's own instructions.
- **Change only the cause.** Improvements or cleanup that come up along the way stay out.
- **Only this ticket:** the change must be able to go to production on its own, without carrying along another one still awaiting approval.
- **Open the pull request** with what changed, why, and how to check it.
- **Before proposing a change to a record,** reread it: another person or routine may have changed it.
- **Way back:** tell the team how to undo the deployment. If it cannot be undone, as with data changes, say that before anything else. The team is the one who deploys.
- **Failed QA:** reproduce the finding, fix the cause, and check what the fix touched.
- **Defect unrelated to the ticket:** open a separate internal ticket and move on.
- **Defect in a `@tropicalhub/*` kit:** do not work around it in the project. Propose the fix in the kit, for the team to approve, with no name, data, or excerpt from the client, because the kit is public. The ticket waits for it only if it depends on it.

## Delivery for validation

What the client reads here follows the same rules as a message to them.

- **Take the client by the hand: they never set up a scenario.** With or without a preview, create the whole test record (deal, company, contact, quote, whatever it takes), equal to the case that failed: if the error needs a quote with 34 items and certain margins, the example has the 34 items and those margins. It goes through the rule that changed, its name says it is a test, and you open it yourself first. List in the ticket everything you created, for the team.
- **Say what changed, with the before and after.** Whatever does not open in a preview, such as a document template, goes as images; without staging, images or video in the ticket.
- **An important part that cannot be seen there:** prove it in another way before delivering, with images or video. Do not hand it over as still to be checked.
- **Changed after approval:** the approval is no longer valid. Say what changed.
- **A request for an adjustment** is about this delivery. Another request becomes another ticket: tell the team.
