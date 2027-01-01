# Before writing to HubSpot: no automation may notify

An automation fires on a record that comes in through the API just as it does on one a person creates on screen: a whole batch becomes one email per contact before anyone notices, and a sent email does not come back.

This applies to every write, of one record or of thousands: creating, updating, importing, associating, moving a stage, running a script, load, or migration. It also applies to a subagent: the briefing repeats the rule.

## 1. Run the lock

```bash
python3 <skill folder>/scripts/automation-audit.py --portal <portal id> --object <objectTypeId> \
  --set hs_pipeline=<id> --set hs_pipeline_stage=<stage> --set hs_pipeline_stage=<other stage> \
  --set hs_object_source=INTEGRATION
```

- One run per object written (ticket `0-5`, contact `0-1`, deal `0-3`), including what is created along the way, such as a ticket's contact.
- `--set` receives **all** the values the records may have. A forgotten value hides an automation.
- `--set property=` (empty) declares what the records do not have, such as the source channel of a ticket created through the API: it cuts the automation and the branch that depend on it. Only declare as empty what was checked on an already written record, because HubSpot fills in properties on its own.
- `--update` when changing an existing record.
- Only exit code 0 clears you. Exit code 3 or any error: do not write.

## 2. Read each automation it points at

What the lock points at is a suspicion, not a verdict. Before telling anyone that it sends, or asking for it to be turned off, follow the path to the action that sends, branch by branch, and say who would actually receive it.

`hubspot workflows get <id>`: enrollment criteria, actions, and the code, when there is any. It goes into the `--reviewed` file (one per line, `flowId:revisionId` and the reason) only when the criteria **prove** that the record does not enroll. A guess does not count. An edited automation changes revision and blocks again.

Indirect ones do not block, but they lead to another trigger: record creation, list, and stage change. Run the lock for the destination too.

## 3. Reaches and notifies: stop

Do not write. Take to whoever is running the session the name of the automation, what it sends, to whom, how many people would be affected, and the possible ways out, such as turning it off during the load, excluding by record source in the criteria, or writing without the data that triggers it. Turning off or editing a client's automation is their decision and is done only on order. Note what was turned off and restore it as it was at the end.

## 4. Prove with a few before the batch

Write a few records, wait at least two minutes, and check on what was written:

- associated contacts: `hs_email_last_send_date` and `hs_email_last_email_name` later than the write;
- associated tasks;
- property history with source `AUTOMATION_PLATFORM`.

Any one of these: stop. Count a send by the date of the last email, not by the cumulative counter, which a recreated contact inherits from the previous one. If the send already happened, count the people affected before reporting any number.

## 5. Long load

Run the lock again before each step, chained with the write, because someone may turn on or edit an automation in the middle.

## What the lock does not see

Tell this to whoever is running the session instead of promising full coverage:

- HubSpot's native notification to the assigned owner, which depends on each user's preferences;
- webhooks and routines of an app or integration installed in the portal;
- sends configured outside automations (satisfaction survey, inbox, chat);
- old classic automation that the CLI does not list.
