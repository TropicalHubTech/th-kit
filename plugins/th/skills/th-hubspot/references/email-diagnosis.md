# Transactional email diagnosis in HubSpot

| Symptom | Likely cause | What to do |
|---|---|---|
| `403 MISSING_SCOPES` with `transactional-email` even with the scope saved in the app | Transactional email add-on not purchased, or scope on the wrong app | Check on screen whether the "Transactional" type exists; check that the environment's token belongs to the app you edited (the first characters of the key); take the purchase to the client |
| Listing emails (marketing) returns 200 and the transactional send returns 403 | They are different scopes | Do not conclude that transactional works; run the test in item 2 of the skill |
| `hs filemanager upload` "succeeds" but the file is at the root with the folder's name | The destination is the file path, not the folder | Upload with the final file name; delete the file created by mistake |
| Public file URL returns 404 right after uploading to a new folder | CDN delay on a new folder | Upload to the root or wait; only use the URL once it returns 200 |
| Template upload fails: missing name, address, or unsubscribe tag | The portal validator treats the template as an email with legal requirements | Add the site settings variables and the unsubscribe tag in the footer |
| Email created through the API shows as batch and not transactional | The API ignores the type on creation and on `PATCH` | Set the "Transactional" type on screen and publish |
| Send returns 200 but the email does not arrive | Unauthenticated domain or sender; blocked as spam; repeated `sendId` | Query `send-statuses`, check DKIM and SPF and the sender, use a new `sendId` |
| A resend silently disappears | Reused `sendId` | Generate a UUID per attempt |
| Personal data appeared on the HubSpot contact | `contactProperties` filled in | Send only `customProperties` |
| API error echoes the user's email in the logs | Logging the error body | Log only the HTTP status |
| Chrome: screenshot times out, dialog invisible | Heavy renderer and dialog outside the accessibility tree | Stop after a few attempts and hand the step to the user |
