---
name: th-zero-downtime-deploy
description: Tropical Hub rule for shipping a new version of any app without taking anyone down, and notifying whoever has the app open. The version is prepared next to the one serving, the proxy switches only after the new one responds, the old one stops after finishing what it was doing, automatic fallback if the new one fails, migrations that coexist with the previous version, people's data outside the version folder, and a live new-version notice with an update button. Use when writing, changing, or running a deploy, deploy script, systemd unit, proxy (Caddy, nginx), or a migration headed for an environment in use, and when creating or reviewing the "o app foi atualizado" (the app was updated) notice.
---

# Zero-downtime deploy, with a new-version notice

People using the app do not go offline because of a deploy, not even for a minute, and do not lose what they are doing. This applies to every environment in use: production, and also staging or test when the team works in it. On a platform that already does this on its own (Vercel, managed services with rolling replacement), check that it does and follow only the notice and migration parts.

## The deploy

- **A script versioned in the app repository,** used by every agent; never only on the server, never a manual service restart. If you change the script, install it on the server in the same piece of work. The project's `AGENTS.md` says how to call it.
- **Prepare alongside:** download, install, and build the new version in its own folder while the old one serves. No building at service startup: that is when the app goes down.
- **Two copies, two ports:** the new one starts on the free port (one unit per port, for example a systemd `app@<port>` template). The proxy switches to it only after it responds on the health route and on the page. Then the old one receives the shutdown signal and finishes the requests in progress.
- **If the new one does not respond,** it is stopped and the old one keeps serving; the deploy fails without anyone noticing, and the agent states the reason with the log.
- **The port is read at startup, never baked in at build time:** two copies of the same build run on different ports. Check that no framework configuration pins the port in the server bundle.
- **Coexisting migrations:** the migration runs with the old version still live, so it only adds (a table, a column that allows null or has a default, an index without locking the table). Renaming or dropping a column, table, or value takes two versions: the first stops using it, the next deletes it. Copy the database before changing tables, where the app makes copies.
- **People's data outside the version:** uploaded files, the email queue, and sends in progress live in a shared folder that each version points to. The version folder is disposable and old ones are deleted.
- **Realtime and queues:** the two copies coexist for a few seconds. The live channel drops and comes back on its own to the new copy; queue tasks and scheduled routines must not run twice because of this (lock or idempotency).
- **Check it live:** after the switch, the health route and a page respond at the public address, and the announced version is the new one.

## The new-version notice

- **Every build has a version identifier,** the same in the browser bundle and in an API route that says which version the server is serving.
- **The screen compares the two** whenever the live connection opens (including the first time, and every time it comes back after dropping). Different: the notice appears. In development, never.
- **The notice says there is a new version and has an update button,** which reloads the page. It does not cover the work, does not shift the layout, does not blink, is announced politely to screen readers, coexists with the connection notice, and can be put off. Once put off, it returns only when a version newer than that one arrives.
- **Never reload by itself** on top of what the person is doing. The saved draft (`th-ui-screens`) takes care of what was being written.
- Screens by the designer, following `th-ui-screens`.
- The notice and the page swap are tested through the app's Simulator (`th-simulator`), without shipping a version.

## Done when

- During a deploy, one request per second to the public address gets no error and none goes unanswered.
- A window opened before the deploy shows the notice right after the switch, without reloading, and the button leads to the new version.
- A deploy of a version that does not start leaves the previous one serving, with no downtime.
