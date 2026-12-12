# HubSpot API versions

`v4` paths are unsupported from 2027-03-30; `v1` to `v3` from September 2027. Calls may still work afterwards, without fixes or stability guarantees. Date-based versions (`2026-09`) ship twice a year and are supported for 18 months.

## Migrating code

1. `bunx @tropicalhub/kit-hubspot check src` lists each path with its end date and replacement.
2. `check --fix src` rewrites only a literal `https://api.hubapi.com/...` URL passed directly to `fetch` or `axios`, where the specs prove the same request and response for that method. Paths given to your own client are all `manual`. Run the tests afterwards: mocks that match the old path fail, and that is expected.
3. For each `manual` line, read the note (which method differs and where), compare the two references in HubSpot's documentation and change code and tests together. Do not rewrite the path alone.
4. `no replacement` stays as it is. Through `request`, give the reason: `allowLegacy: { reason: "..." }`.
5. Entries marked `not checked` fail the command. A line with a path the command cannot read: review it by hand, then silence it with a `kit-hubspot-ignore` comment. A file it did not read (too large, not UTF-8, a link that leads outside): fix it or leave it out with `--exclude <path or glob>`; a comment cannot silence those.

## Where the version goes

It is not always a swap in place: `/crm/v3/objects/deals` becomes `/crm/objects/2026-09/deals`, `/conversations/v3/conversations/threads` becomes `/conversations/conversations/2026-09/threads`. Never build the new path by hand; take it from `check` or from the refusal message of `request`.
