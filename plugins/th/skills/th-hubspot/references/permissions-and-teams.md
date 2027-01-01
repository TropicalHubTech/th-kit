# Users, teams, and permissions: extra care before touching

Changing who sees or edits what in the CRM looks small and often creates the problem next door: one access is fixed and the access of whoever works alongside breaks. It is a recurring mistake, and the client is the one who feels it. This reference applies to any change to a user, team, permission, record owner, shared view, or a tool's access to the CRM (including a custom screen that starts being used by more people).

## How HubSpot decides who sees (confirmed in the official documentation)

- On contacts, companies, deals, tickets, tasks, and custom objects, view, edit, and delete access has three levels: all records, the records of the user's team, or only their own. There is an option to include unowned records.
- Someone with "team" access sees the records of **any member of their teams**, not only of the primary team. An additional team gives access to its records.
- A parent team sees everything below it; a child team does not see the parent's records (only on accounts with this feature).
- The record's team property follows the owner's primary team; changing the owner changes the record's team.
- Deleting a team that has records assigned to it, with no other team, leaves those records available to everyone in the account.
- Only a Super Admin or someone with "adicionar e editar usuários" (add and edit users) touches teams and permissions.
- The documentation does not say whether the change applies immediately to existing records, nor does it describe record sharing between users of the same portfolio. Do not assert either one: check in the portal after changing.

## Before changing anything

1. **Find out the current design and why it exists.** List users, teams, and who is in each one (`hubspot` CLI or users API) and ask for the reason when it is not obvious. A client may have, for example, one team per sales rep to handle temporary cover and for reps who work in pairs. Removing someone from a team or tightening a permission undoes that purpose.
2. **When giving access to a new user** (new tool, new screen, new rep): look at **all** their teams, primary and additional, and who else is in them. They will see the portfolio of all those members. Too much access is the most common mistake; check whether anyone started seeing what they should not.
3. **When restricting access:** look for who works together (pairs, substitutes, coordinators). Tightening to "only their own" cuts off the partner on the same deal. List these neighboring cases before applying.
4. **The design of who sees what is the client's business rule.** Map the effect, present the options with the consequence of each, recommend, and ask for the decision (see "Business rules belong to the client"). Do not choose for them and do not apply anything "for now".
5. **See what else depends on it:** saved reports and views, automations that use the owner or the team, record rotation, notifications, integrations, and custom screens that read the CRM.
6. **Record the previous state** (user, primary and additional teams, permissions, owner of the affected records) so you can go back.

## When applying

- One user or one team at a time, never in bulk, and only on the explicit order of whoever is running the session. Say beforehand what will change and who will be affected.
- After each change, confirm the effect on both sides: what the user can now see and what they can **no longer** see, including the portfolio partner. Ask the client to check with a real case when there is no way to see it from the user's view.
- If a record or list disappeared for someone, undo the last change using the previous record; do not fix it with a second change on top.

## What to tell the client

A message about access describes the expected effect before acting: who starts seeing what, who stops seeing it, who works in pairs and how that ends up. Record their decision in the reply.
