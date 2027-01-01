---
name: th-missing-permission
description: Tropical Hub rule for when an integration (Slack, GitHub, Google, HubSpot, Microsoft, AWS, ERP, or any other) refuses something for lack of a permission, scope, or access. The answer and the app's notice give the exact technical name of what is missing, copied from the error or confirmed in the official documentation, what type it is (user, bot, app, administrator), where it is granted, and what to do next. Use when connecting or reconnecting a service, on receiving 401, 403, missing_scope, insufficient permissions, or AccessDenied, when asking someone to grant access ("libera o acesso", "falta permissão"), and when creating or reviewing a connection screen, permission notice, manifest, or scope list.
---

# Missing permission: always by its exact name

Whoever is going to grant access looks for one word in a long list of permissions. A notice that only describes what is missing forces the person to guess which one it is, and they come back to ask. This applies to what the agent answers and to what the app shows.

## What every notice and every request carries

1. **The technical name, copyable and identical to the service's** (`im:history`, `Contents: Read and write`), with everything that is missing at once. The name comes together with the plain-language explanation, never in place of it.
2. **What it unlocks,** in a few words, so the person knows what they are authorizing.
3. **What type it is and who it depends on:** user or bot, delegated or application, read or write; and whether it is the person themselves, the app owner, or the administrator who grants it.
4. **Where it is granted:** the name of the page and section as they appear in the service, with a direct link when there is one.
5. **The next step:** reconnect, reinstall, approve, replace the key. In most services, access already granted does not gain the new permission on its own.

## How to find the name, in this order

1. **Read the whole error,** body and headers. Many services already say what is missing.
2. **Compare what the connection has with what the code needs.** What it has comes from the service itself, never from what was requested: the person may have unchecked an item on the authorization screen.
3. **Confirm in the official documentation, searching the internet, even when you think you know.** Names change, split, and get retired. Find the page of the method or action that failed; it lists the required permission. A forum is a lead, not proof.
4. **Could not find or open the page?** Say what you tried and the error you got. Never make up a name or present a guess as certain.

Never print the token to find this out.

## Where each service says it

| Service | Where to read what is missing | What is costly to confuse |
|---|---|---|
| Slack | `missing_scope` error; the `x-oauth-scopes` header shows what the token has; each method's page lists what is required | User scopes (User Token Scopes) and bot scopes (Bot Token Scopes) are separate lists. Receiving messages also requires the subscribed event, such as `message.im`. A new scope only takes effect after each person authorizes again |
| GitHub | `X-Accepted-GitHub-Permissions` header in the refused response | GitHub Apps and fine-grained tokens use permissions with a level (Contents: write); classic tokens use scopes (`repo`). A new permission on a GitHub App has to be accepted in each installation |
| Google | `ACCESS_TOKEN_SCOPE_INSUFFICIENT` or `insufficientPermissions` reason; the scope is a full address, such as `https://www.googleapis.com/auth/drive.readonly` | `accessNotConfigured` and `SERVICE_DISABLED` are not scopes: the API is disabled in the project, and what you state is the API name. An IAM role does not fix a missing scope |
| HubSpot | `MISSING_SCOPES` category, with the name in `requiredGranularScopes`; in `@tropicalhub/kit-hubspot`, `error.missingScopes` | The same error can appear when the account's plan does not include the feature: check the plan before telling anyone to check the scope |
| Microsoft | The method's page in Microsoft Graph, under permissions | The same permission (`Mail.Read`) exists as delegated and as application, with different reach; the application one requires administrator consent |
| AWS | The `AccessDenied` message carries the action (`ec2:DescribeInstances`) | Also state the resource and the identity that was refused |
| Others | The authentication or method page in the official documentation | If the service gives no technical name, use the option's name as it appears on its screen |

## In the app

- **The server says what is missing, the screen shows it.** The response carries the list of names, computed from the same list the code uses to request access. A notice with the name typed by hand goes stale at the first new permission.
- **A single place defines what the app needs.** The authorization request, the app manifest, and the check come from it; if one of them forgets an item, the person reconnects and the notice persists.
- **Everything in one request.** Combine what is missing now with what the next already finished feature will need, so the person authorizes once.
- **Only what is necessary.** Between two permissions that work, the narrower one.
- **The name is selectable or has a copy button,** in a code font, without breaking in the middle or overflowing the width on a phone.
- **The rest keeps working.** A missing permission turns off only what depends on it, and the notice says what.
- **The reader cannot grant it?** The notice follows the `th-unblock-request` skill: it says who grants it and takes the exact name to that person.
- **A client-facing page is the exception:** the client reads what stopped working and that the team has already been notified, without the technical name, unless they are the one who grants it.

## Proof

Rule test: remove a scope from the simulated connection and check that the response carries that name, and only that one; check that the manifest and the authorization request have the same scopes as the check.

## Review

- A notice or answer that says a permission is missing without the exact name: **must-fix**.
- A name not confirmed in the error or the official documentation: **must-fix**.
- A service error that carries the name and the app discards it: **should-fix**.
- Manifest, request, and check with different lists: **should-fix**.
