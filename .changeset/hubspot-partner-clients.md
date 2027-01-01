---
"@tropicalhub/kit-hubspot": patch
---

Migration table derived again from HubSpot's live specs. HubSpot no longer documents batch update and associations of `partner_clients` in v3, so `check` stops calling the batch update identical, and the status of an async folder update now has a date-based path.
