# Preparing the test for the client

The client does not set up scenarios. When the delivery is testable, we leave the case ready, in the same state as the report, and they only open it and check. A long step list that starts with "crie uma cotação, adicione itens, converta..." (create a quote, add items, convert) is work handed back to the client: it is only justified for what they really need to do, which is the action being tested.

## 1. Build it through the API, never by clicking

- **No browser for creating data.** Opening the screen and clicking is slow, fragile, and leaves no record. Use the CRM CLI and the ERP API; the browser is only for checking the screen afterwards, if possible.
- **CRM (`hubspot` CLI):** explicit `HUBSPOT_PORTAL_ID`; create the record in the staging pipeline, with the associations (company, contact) and the person who will test as owner; update properties with `--dry-run` and then `--digest` and `--confirm` when the CLI asks. Reread the record afterwards.
- **ERP (any of them, staging only):** the client may have SAP or another ERP. Use the way the API project itself already talks to the ERP (HTTP client, SDK, development `.env` credentials read inside the process, in a script in `/tmp`), without inventing another path. Never print a credential. Check the environment before writing: staging host and database, never production's (compare the host by hash if the names are the same and check the document numbering). Supporting reads in the ERP database only with `SELECT` (or the read equivalent).
- **Never in production** and never with a real client's data: the scenario uses a customer and items from the test environment.

### If the ERP is SAP Business One

- **Write through the staging Service Layer, using the project's HTTP client as it already is.** It is how the API talks to that server every day; an expired or self-signed certificate in staging is common and is not a problem or a reason to stop, to open a renewal request, or to ask for authorization. Do not replace or reconfigure the project's client, and do not run a "safer" test on the side that fails because of this.
- Check only what matters: the Service Layer host and the staging database host are different from production's (host hash), and the document numbering matches staging's.
- Supporting reads in HANA only with `SELECT`; the document's version history (`ADOC`/`ADO1`) shows the before and after of each write.

## 2. Clone an existing document, do not invent one

1. Find in the test environment a document already in the state the case needs (e.g. partially converted, pending approval, with an attachment).
2. Read all of it, remove read-only, null, and empty fields (the ERP rejects an empty string in a field with a list of values), and write a new one, changing only what identifies it: the link to the CRM record, dates, comment.
3. Mark everything as a test in the comment or name ("TESTE <ticket> - pode excluir", meaning test, safe to delete), so nobody gets confused.
4. If the ERP rejects it, read the message and adjust **one field at a time**, copying the value from the source document. Add-on validations usually cover: factors vs. quantity (the product has to match exactly), delivery date not earlier than the document date, tax, incoterms, minimum length. Do not guess values.
5. To create the derived state (an order from quote lines, for example), also clone the derived document from an existing one and point it to the new base document.

## 3. Link and check

- Fill in on the CRM record the link properties the screen reads (document id and number, customer, branch, contact, salesperson), copying them from a reference record, and check that the ERP document points back to the record.
- **Reread everything before claiming it is ready:** document status, state of each line, amounts, links on both sides.
- If you did not open the screen with the scenario, tell the user: it is a known limitation, not a detail.

## 4. Prove the trigger

When the client tests with the fix already in place, their test always passes and does not show the defect. So, in the same scenario, **prove the before and after yourself**: reproduce the failure with the old behavior (e.g. the value production used to send is rejected) and show that the new behavior passes, rereading afterwards to confirm that nothing was written wrong. Report both ends to the user. If you could not set off the trigger through the screen's real flow, say which part you proved through the API and which you did not.

## 5. What goes in the message to the client

The test object is a convenience we offer, not an obligation for the client. The message carries **both paths**:

**A. With what we left prepared**
- One sentence saying we left the scenario ready and that they can use it.
- Direct link to the test record.
- The starting state in one sentence, in the screen's words (what already exists on the record and what is still open).
- Short steps, only actions and screen labels, and what they should see at the end.

**B. Without what we left prepared**
- One sentence saying that, if they prefer to test with a (test) record of their own, that works too.
- What the record needs to have for the test to count (the starting state, described in the screen's words, as the case requires), and the environment to do it in.
- The same steps for the action being tested and the expected result, written so they work with any record in that state, without depending on the id, number, or name of what we prepared.
- If building the state takes many clicks, give the shortest path to get there.

Never leave the client without path B: the prepared object may have been changed, deleted, or not fit their case. No internal id, field name, table name, or script name. Follow the `th-client-message` skill for the rest.

## 6. Record, authorization, and cleanup

- Creating a test record in staging at the user's request is allowed; list what you are going to create beforehand. Writing to a property mirrored from the ERP, changing someone else's existing data, or deleting requires an explicit order.
- **Never delete** what you created: ERP documents are not erased, and closing one may require a reason. Record everything that was created (environment, type, and ids) in the answer to the user and in the issue comment, so the cleanup belongs to whoever decides it.
- Delete your temporary scripts and files when done (literal names, no globs) and close the browser tabs you opened.
