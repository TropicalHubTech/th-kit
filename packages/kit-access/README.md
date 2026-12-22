<div align="center">

# 🛂 @tropicalhub/kit-access

**Permissions in code, roles on a screen. Who may do what, everywhere or only for one client or project, decided the same way on the server and in the browser.**

[![npm version](https://img.shields.io/npm/v/@tropicalhub/kit-access?style=flat-square&color=cb3837&logo=npm)](https://www.npmjs.com/package/@tropicalhub/kit-access)
[![license: MIT](https://img.shields.io/npm/l/@tropicalhub/kit-access?style=flat-square&color=blue)](https://www.npmjs.com/package/@tropicalhub/kit-access)
[![bun](https://img.shields.io/badge/runtime-bun-f9f1e1?style=flat-square&logo=bun&logoColor=black)](https://bun.sh)
[![TypeScript](https://img.shields.io/badge/types-included-3178c6?style=flat-square&logo=typescript&logoColor=white)](https://www.npmjs.com/package/@tropicalhub/kit-access)

</div>

---

## ✨ Why

- 🎯 **The code asks for a permission, never for a role.** A new role needs no release, and a misspelled permission does not compile.
- 📍 **Everywhere or in one place.** The same role can be given for the whole company or for a single client, project or team.
- 🪜 **Managing people is not a way up.** Nobody gives, takes or edits what they do not hold themselves.
- 👑 **Always somebody in charge.** The owner role holds every permission, future ones too, and one active owner always remains, even when two leave at the same instant.
- 🧾 **History included.** Who changed what and when, with ids only.
- 🔗 **Your transaction.** The change, your own writes and the event that announces it commit together.
- 🧪 **Proven by a suite you can run.** `runAccessConformance` checks the rules against memory, Postgres or your own store.
- 📦 **No dependency.** The part that decides weighs <!-- bench:size.sizes.kit-access/policy.gzipBytes /1000 -->0.9 KB in the browser.

## 📦 Install

```bash
bun add @tropicalhub/kit-access
```

## 🚀 Quick start

```ts
import {
  createAccess,
  createMemoryAccessStore,
  defineAccess,
  OWNER_ROLE_ID,
  SYSTEM,
} from "@tropicalhub/kit-access";

const policy = defineAccess({
  scopes: ["client"],
  permissions: {
    "invoices.read": { scopes: ["client"] },
    "salaries.read": {},
    "roles.manage": {},
    "members.manage": { scopes: ["client"] },
  },
});

const access = createAccess(policy, {
  store: createMemoryAccessStore(), // createPostgresAccessStore(sql) in production
  manageRoles: "roles.manage",
  manageMembers: "members.manage",
});

await access.assign({ subjectId: "maria", roleId: OWNER_ROLE_ID }, { by: SYSTEM });
const { role } = await access.createRole(
  { name: "Account manager", permissions: ["invoices.read"] },
  { by: "maria" },
);
await access.assign(
  { subjectId: "joe", roleId: role.id, scope: { kind: "client", id: "acme" } },
  { by: "maria" },
);

const joe = await access.of("joe");
joe.can("invoices.read", { client: "acme" }); // true
joe.can("invoices.read", { client: "other" }); // false
joe.reach("invoices.read", "client"); // { everywhere: false, ids: ["acme"] }
```

In the browser, with the `grants` your API sent:

```ts
import { policy } from "./policy";

const me = policy.access(grants);
me.canSomewhere("invoices.read"); // show the menu entry
```

## 📚 API

| Entry                              | What it has                                                                                         |
| ---------------------------------- | --------------------------------------------------------------------------------------------------- |
| `@tropicalhub/kit-access`          | `defineAccess`, `createAccess`, `createMemoryAccessStore`, `AccessError`, `SYSTEM`, `OWNER_ROLE_ID` |
| `@tropicalhub/kit-access/policy`   | `defineAccess` and its types, safe for the browser                                                  |
| `@tropicalhub/kit-access/postgres` | `createPostgresAccessStore(sql)`; tables in `sql/access.sql`                                        |
| `@tropicalhub/kit-access/testing`  | `runAccessConformance`                                                                              |

The rules, the refusal codes and the limits are in [AGENTS.md](./AGENTS.md).

## 🤖 For AI agents

`AGENTS.md`, `llms.txt` and `llms-full.txt` ship in the package, with a skill under `skills/`: `bunx @tropicalhub/skills install`.

## 📄 License

MIT
