---
name: th-unblock-request
description: Tropical Hub rule for when someone tries to do something and is blocked by something only another person can solve (missing record, permission, approval, limit, configuration). The refusal says what is missing and who solves it, and offers a button to notify that person; the notice is a notification of its own type, from someone who is blocked, without repetition (one per block, later arrivals only join the wait), and it resolves itself when the block goes away, notifying everyone who was waiting. Use when creating or reviewing a refusal message, permission, approval, notification, or any flow where someone depends on another person to continue, in any app, website, or system, including requests such as "avisa quem resolve" or "pede liberação".
---

# Unblock request: blocked, notify whoever solves it, only once

A refusal that tells the person to go find someone leaves the work stalled and depends on them remembering, finding, and convincing that someone. Every product we build solves this inside itself: the screen says who solves it and notifies that person with one click, without five people blocked at the same point turning into five notices.

## When it applies

- **Applies:** the action was refused because of something the person cannot solve and someone else can. Examples: a missing record that belongs to another role (cost, contract, price, price table), a permission they do not have, a pending approval, a limit reached, a system configuration, a record archived or locked by someone else.
- **Does not apply:**
  - an error the person fixes on their own (invalid field, data missing from their form);
  - a network or server failure, which is solved by trying again;
  - anything they can solve themselves. In that case the refusal takes them straight to where it is solved, with the context already filled in, with no request.
- **The same refusal changes depending on who reads it.** Someone with permission to solve it sees the way to solve it; someone without it sees the request. Both come from the same permission check the screen already uses.

## The refusal

- **Says what is missing, whose it is, and who solves it,** with the names used on screen.
  - Whoever solves it is the role or the people who have the right permission; never a generic "administrador" when the system knows who it is.
  - A permission or scope of a connected service goes by its exact technical name (`th-missing-permission`).
  - It never reveals restricted data: the salary is missing, without the amount; the contract is missing, without the numbers.
- **Carries the notify button next to the text,** where the refusal appears (field, notice, empty screen), not on another screen. The person may add a short, optional note.
- **What they were doing is not lost:** the form stays filled in and the draft is saved. When the block is gone, they finish from there.

## One block, one request

- **Request key:** the type of block plus what is blocked, at the level where it is solved. For example, one person's salary in one month, a project's contract, a permission on a record.
  - Two people blocked by the same key are in the same request.
  - One person blocked by two keys makes two requests.
- **Whoever arrives later does not notify again:**
  - in place of the button, the screen says that whoever solves it has already been notified, when, and by how many people;
  - it offers to join the wait, to be notified when it is solved;
  - joining the wait does not generate a new notification.
- **The same person does not resend right away.** Reminding again becomes available only after an interval (one day, for example), once per interval. The reminder updates the existing notification instead of creating another.
- **The guarantee is on the server:** one row per open key, with uniqueness in the database and idempotent sending. Two clicks at the same time, in two tabs or by two people, yield a single request. Hiding the button on screen is not enough.

## The solver's notification

- **Goes to everyone with the permission that solves it,** within their scope (that client's manager, not every manager). It never goes to someone who cannot solve it. It never goes only to the account owner.
- **Is its own type, different from the others:**
  - shows that someone is stopped, waiting;
  - stays on top until resolved;
  - says how many people are waiting and since when;
  - does not disappear when read, because reading does not solve anything.
- **Leads straight to where it is solved,** with the context filled in (the person, the month, the project), so the solver does not have to search.
- **Also arrives outside the screen,** through the channel the product already has (email, push, Slack), with no restricted data and respecting the person's preference.

## Resolves itself

- **The request closes when the block goes away,** through the change's own event, checking the condition again. For example, the salary on record covers the day, the contract was created, the permission was granted. It never depends on someone clicking "resolvido" (resolved).
- **Everyone who was waiting is notified** that they can now continue, with the link back to what they were doing.
- **The solver can refuse the request,** with a short reason. Those waiting receive the reason, and the refusal does not ask again on the same key until something changes.
- **Without an owner for too long,** the request moves up to the next role that can solve it, if there is one. The refusal never ends up with no destination.

## Real time and data

- The request's state (open, how many are waiting, resolved) is live for whoever has the refusal on screen and for the solver.
- The request stores: who asked, who is waiting, the key, when, the note, and the resolution. It does not store restricted values.
- Logs and telemetry count requests by type, without names or notes. A block that keeps recurring is a sign of missing configuration or badly distributed permissions, and serves to fix it at the source.

## A foundation, not screen by screen

It is a capability that repeats. It is born as a foundation (`th-core-capabilities`): the type of block is a declaration with the key, the permission that solves it, where to solve it, the condition that checks whether it is still blocked, and the event that triggers the check. A new refusal gets the request just by declaring this. An assistant or another program that hits the same block uses the same request.

## Proof

Rule test:
- two people and two simultaneous clicks on the same key generate one request and one notification;
- the reminder respects the interval;
- the notification only reaches those who have the permission, within scope;
- the request closes itself when the condition goes away, and notifies those who were waiting;
- someone who cannot see the record gets the same response as for a record that does not exist.

## Review

- A refusal for something only another person can solve, without saying who or offering the notice: **should-fix**.
- A notice that repeats per person or per click: **must-fix**.
- A notification that goes to someone who cannot solve it, or that carries restricted data: **must-fix**.
