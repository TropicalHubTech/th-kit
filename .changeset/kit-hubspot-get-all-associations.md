---
"@tropicalhub/kit-hubspot": patch
---

`get(type, id, { associations })` now answers every associated id. Before, a record with more associations than HubSpot sends along with it came back with the first ones only and nothing said so. When there are more, `get` reads them from the associations listing: one more request per 500 ids of that type, none for the usual record.
