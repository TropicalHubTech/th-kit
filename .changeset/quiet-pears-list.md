---
"@tropicalhub/kit-ai": minor
---

The model catalog brings an `opencode` driver, for OpenCode's public lists of models.

- At OpenCode's addresses listing needs no key, and a key or header you gave is never sent to the list; a `url` of yours is asked like any other. Each model keeps its exact id, with maker, name, release date, limits, capabilities, kind and the API's price with its longer-context tier.
- `auth: "subscription"` on a declaration is the Go plan: its own list and address, covered by default like the other subscriptions. **With OpenCode's "Use balance" on (Go Teams starts with it on), declare `isCovered: false`**, or calls cost money with zero in the ledger and no ceiling.
- A price by the hour counts at its dearer value, one that changes on a date changes that day even from a kept list, and a condition, cost key or unit the kit cannot apply leaves the model without a price.
- An OpenCode icon for `providerIcon`, and `zhipuai` is now read as the maker `zai`.

`ProviderDriver` gains `"opencode"`: a `switch` or `Record` over it that must be exhaustive needs the new case.
