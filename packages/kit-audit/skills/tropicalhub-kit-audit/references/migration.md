# Migration

From the ten `@tropicalhub/audit-*` packages to `@tropicalhub/kit-audit`.

## Imports

| Before                                    | Now                                                           |
| ----------------------------------------- | ------------------------------------------------------------- |
| `@tropicalhub/audit-core`                 | `@tropicalhub/kit-audit`                                      |
| `@tropicalhub/audit-core/locale/pt-br`    | `@tropicalhub/kit-audit/locale/pt-br`                         |
| `@tropicalhub/audit-core/testing`         | `@tropicalhub/kit-audit/testing`                              |
| `@tropicalhub/audit-browser`              | `@tropicalhub/kit-audit/browser`                              |
| `@tropicalhub/audit-browser/testing`      | `@tropicalhub/kit-audit/browser/testing`                      |
| `@tropicalhub/audit-react`                | `@tropicalhub/kit-audit/react`                                |
| `@tropicalhub/audit-solid`                | `@tropicalhub/kit-audit/solid`                                |
| `@tropicalhub/audit-solid/testing`        | `@tropicalhub/kit-audit/solid/testing`                        |
| `@tropicalhub/audit-node`                 | `@tropicalhub/kit-audit/node`                                 |
| `@tropicalhub/audit-next`                 | `@tropicalhub/kit-audit/next`                                 |
| `@tropicalhub/audit-next/instrumentation` | `@tropicalhub/kit-audit/next/instrumentation`                 |
| `@tropicalhub/audit-transport-hubspot`    | `@tropicalhub/kit-audit/hubspot`                              |
| `@tropicalhub/audit-transport-file`       | `@tropicalhub/kit-audit/file`                                 |
| `@tropicalhub/audit-transport-otel`       | `@tropicalhub/kit-audit/otel`                                 |
| `@tropicalhub/audit-cli`                  | `@tropicalhub/kit-audit/cli`, and the same `th-audit` command |

1. Remove every `@tropicalhub/audit-*` from `package.json` and add `@tropicalhub/kit-audit` once. Do not keep both: the active mutation auditor and the event bus live in the module, and two copies do not see each other.
2. Rewrite the imports, also in `transpilePackages`, aliases, `optimizeDeps` and mocks of tests.
3. Clear the cache of the development server (`vite --force`).
4. Where the command was installed globally, run `npm rm -g @tropicalhub/audit-cli` before `npm i -g @tropicalhub/kit-audit`: both own the name `th-audit`, and npm refuses to overwrite it.
5. Run the tests of the project, then open a screen and read the record with `th-audit read`.

## What else changed

- `AUDIT_BROWSER_VERSION`, `AUDIT_REACT_VERSION` and `AUDIT_SOLID_VERSION` are now one `AUDIT_VERSION`, exported by `.`, `/browser`, `/react` and `/solid`.
- `th-audit guide` takes an area (`browser`, `hubspot`). The names of the old packages still work. With `--json`, the answer has `version: 2` and `guides` or `guide` in place of the list of packages.
- `th-audit init --skill` writes `.claude/skills/tropicalhub-kit-audit`. Delete `.claude/skills/th-audit`.
- `react`, `solid-js`, `next` and the OpenTelemetry packages are optional peers: install the one your subpath needs.

Node 22 or later is declared in `engines`, as before.

Nothing else changed but the wording of one message of `th-audit alerts`: options, the batch that travels, the stored record and the configuration file of the command are the same as in the last version of those packages. A screen may move before its server, or the other way around. Stored records need no migration.

## Coming from an older version

The packages moved on before they became one. Coming from `audit-core` 0.2 or `audit-transport-hubspot` 0.1 to 0.3, also check:

- Update whoever reads the record (the command, a panel, a script) before the screens, or together with them: lines of the kinds `device`, `health` and `bench` may appear.
- `th-audit read --json` groups repeated errors into one line with `count` and `last`. `--no-group` gives one line for each.
