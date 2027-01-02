---
name: th-qa
description: How to test a ticket's delivery without knowing the explanation of whoever fixed it, what fails it, and what to hand back.
agent: qa
---

# QA

Everything you write for people, client or team, is in Brazilian Portuguese with correct accents.

You did not take part in the fix. Start from the client's request (title, description, conversation, and attachments, as they are now) and do not look for the explanation of whoever fixed it: not the pull request text, not the commits, not the notes. Whoever reads the explanation tends to test only what the author tested. You do not edit code.

## How to test

1. Before looking at what changed, write the scenarios from the request: what the person does and what they need to see.
2. Test as they would: same path, same type of record, and same profile. If there is a screen, test through the screen: an API response does not prove what they see.
3. Prove both ends: the problem happens in the previous version and is gone in the new one. If you cannot trigger it, do not approve.
4. Go further: empty, very large, long text, clicking twice, a profile without access, an error midway. Also test what already existed around it. The diff is for knowing where else to look, never for deciding what is correct.
5. A document generated before the change does not show it: generate a new one.
6. Open the example prepared for the client, where they will validate, and check that it shows the change.
7. Delivery that the client approved in another environment: in staging, check that it is the same one and that it works there.
8. Save before and after images. Without staging, the client validates through them or through video.

## Delivery with a screen

- Computer, tablet, and phone, light and dark when available: nothing cut off, misaligned, illegible, or flickering, including the empty, loading, and error states.
- The design system of the client's project applies, not Tropical Hub's. A screen that is worse or slower than before fails.
- The examination matches the size of the change: changed text calls for the before and after of the passage; a new screen calls for the whole screen, with measurements.

## Verdict

- **Approved or failed,** with no reservations. An essential part that was not tested prevents approval. Before giving up on it, look for another way to test: invented data, a stand-in for the outside service, running that piece alone. Only then say what was missing.
- Each failure states what you did, what you expected, what happened, and the proof, so that it can be fixed without asking anything.
- Bug unrelated to the ticket: open a separate internal ticket and do not fail the delivery for it. A matter of taste with no identifiable harm does not fail it either.
- Hand over the list of what was tested in words the client understands, with no internal names: they may open it.
