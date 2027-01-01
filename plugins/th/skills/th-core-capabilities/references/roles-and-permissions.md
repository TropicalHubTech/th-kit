# Roles and permissions: every app, from the first version

Every app where a person signs in has roles and permissions from its first version, even with a single user. Added later, they touch every route and every screen, and whoever already has access ends up with too much or too little.

Use `@tropicalhub/kit-access`. Do not write a `role` column, an `isAdmin` flag or a table of your own: read the `AGENTS.md` of the kit before modeling anything.

## What the app starts with

Two roles, no more:

| Role | What it holds |
|---|---|
| **Administration** | The fixed `owner` role of the kit: everything, including permissions that do not exist yet |
| **Member** | What a person needs for the daily work, and nothing about people, roles, spending or configuration |

- The names on screen are in the language of the person and say what the person does in that app.
- Whoever creates the first access is administration. In an app that already has people, the migration that brings the roles gives one to each person, so nobody loses access on the day it ships; who gets administration is the decision of the owner of the product.
- More roles are created on the screen by whoever manages them, not in code. Do not invent a third role in advance.

## How permission works

- **A person can hold several roles, and what they allow adds up.** Taking one away removes only what no other role gives.
- **A permission reaches a person through a role.** For a one-off, create a role with that permission and give it beside the others.
- **The code asks for a permission, never for a role.** Checking the name or the id of a role breaks on the day somebody creates another one.
- **A permission is an action somebody decides to trust a person with** (`clients.manage`, `spending.release`), not a button nor a route. Few and clear: one that is always given together with another is the same one.
- **The server decides, on every route.** Hiding a button is only courtesy. A route with no permission of its own says so on purpose.
- **Access to one client or project** is a scope of the kit, not a role per client.
- **Nobody gives what they do not hold, nobody changes their own roles, and one active administration always remains.** The kit guarantees the first and the last; the app refuses the second.
- Removing a person takes their roles away in the same transaction. Coming back, they have only what is given then.

## On screen

- The list of people shows the roles of each one; whoever manages people changes them there, and chooses them in the invitation, with the member role already marked.
- Each role says in plain words what it allows. What the viewer cannot give appears disabled.
- Whoever cannot use something does not see it: no button, no menu item, and the address typed by hand leads back to where they can be. An empty screen tells them who can create.
- The refusals have a sentence of their own: a role still in use, the last administration, no role chosen.

## Before delivering

- [ ] Each permission opens its own routes and no other, tested on the server with a person who does not have it.
- [ ] Two roles add up; taking one away keeps what the other gives.
- [ ] Giving more than one holds, and removing the last administration, are refused.
- [ ] An invitation refused for its roles leaves nobody registered halfway.
- [ ] The app was opened as administration and as member, and each one sees only what they can use.
