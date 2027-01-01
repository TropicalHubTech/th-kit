---
name: th-simulator
description: Tropical Hub rule for testing what is hard to make happen (new-version notice and its animation, dropped connection, server down, access revoked, incoming notification, first use, empty screen, expiring deadline, rare error) without a deploy, without touching the database, and without waiting. It is a Simulator inside the app itself, which exists only on localhost, test, and staging and fires the real component with one click. Use when creating or changing anything that appears only in a rare situation, when handing an animation or notice to someone to test, when preparing a test or staging environment, and when asked "como eu testo isso?".
---

# Simulator: trigger with one click what is hard to make happen

If seeing a screen, a notice, or an animation requires a deploy, taking down the network, touching the database, or waiting for a deadline, the person does not test it, and the defect reaches users. Every app of ours with an interface has a Simulator: a screen that lists these situations and triggers each one on the spot.

## When a simulation is born

- **In the same commit as the feature,** whenever the situation does not appear within a few clicks in normal use. The question before delivering: can the person who will check this see it now, on their own, as many times as they want? If not, the simulation is missing.
- **Common cases:** a new version and its arrival; connection lost and restored; server refusing or slow; permission revoked with the screen open; expired session; a notice or message from another person arriving; welcome, first steps, and anything that animates only the first time; empty screen, huge list, and long text; a deadline expiring, day or month rollover; a failing payment, integration, or send; error pages.
- **Does not go in** whatever can be done in a few clicks with test data: for that, prepare the record.
- An existing app without a Simulator: create it when the first such situation appears, with only that one.

## How it works

- **What appears is the real thing.** The simulation fakes only the origin of the event (the response saying there is a new version, the connection drop, the incoming event) and lets the rest follow the real path: the same component, the same animation, the same button with the same effect. A copy drawn for the test proves nothing.
- **The hook is small:** one entry point where the feature already receives the event. If test conditions have to be spread through the component, the feature is mixing origin and appearance: separate them.
- **Declarative registry:** each simulation is an item with an identifier, group, name, what the person will see, how it ends, and the function that fires it. A new situation is a new item, without touching the screen.
- **Repeatable** as many times as wanted, without clearing the browser or the database. Anything that lasts has a maximum duration, shows that it is active, and can be stopped.
- **Fires from where the person is:** besides the screen, through the app's search or shortcuts, because notices and animations appear on top of a screen in use.
- **Clock and other people's data:** what depends on a date gets "now" from a single place, which the simulation moves forward; what depends on a record uses made-up data, created through the app's normal path.

## Outside production only

- **The server decides,** based on where the app is running, with a single rule. An unknown place counts as production. Never by URL parameter, person's role, or a key stored in the browser.
- In production the screen responds that it does not exist, does not appear in menus, search, or help, and the trigger function does nothing.
- **Writes nothing and affects no one:** it applies only to the tab of whoever clicked. If the situation only exists by writing data, it creates a marked test record, in the test environment, and knows how to delete it.
- An automated test protects this rule: in production and in an unknown place, never.

## What the simulation does not prove

It shows the screen's appearance and behavior. It does not prove that the real event arrives: check that once on the real path when it is created or changed (a deploy to the test environment, a real network drop, two accounts). Tell the tester what was verified each way.

## When handing off for testing

Say where the Simulator is, the name of the simulation, and what should appear. Never ask the person to run a command, change the database, or wait for a deploy to see a screen.

## Done when

- The person triggers the situation on their own, on localhost and in the test environment, and can repeat it.
- Whoever built it watched the whole result through the Simulator, in light and dark and with reduced motion.
- In production none of this exists, with the test that protects the rule passing.
- The project instructions say where the registry is.
