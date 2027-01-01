# Minimal monorepo files (proven with Bun 1.5.0)

Example scope: `@acme`. Replace it with the project name, in English.

## Layout

```
.
├── package.json
├── bunfig.toml
├── tsconfig.json
├── bun.lock
├── .gitignore
├── AGENTS.md
├── ROADMAP.md
├── apps/
│   ├── api/        (Bun.serve)
│   ├── web/        (Next.js on Bun, only if there is a screen)
│   └── worker/     (optional)
└── packages/
    ├── config/     (base tsconfig)
    ├── contract/   (validators, types, and error codes)
    └── db/         (optional)
```

## Root `package.json`

```json
{
  "name": "acme",
  "private": true,
  "workspaces": ["apps/*", "packages/*"],
  "catalog": { "typescript": "^5.9.0", "@types/bun": "latest" },
  "scripts": {
    "typecheck": "bun check",
    "format:check": "bun fmt --check",
    "lint": "bun lint --no-script",
    "test": "bun test",
    "check:names": "bun run packages/config/check-names.ts"
  }
}
```

No `dependencies` at the root. The `check:names` script exists only when the project has the checker for Portuguese names; without it, remove the line.

## Root `tsconfig.json` (references only)

```json
{
  "files": [],
  "references": [
    { "path": "apps/api" },
    { "path": "packages/contract" }
  ]
}
```

One entry per package that has a `tsconfig.json`. `bun check` at the root verifies all of them.

## `packages/config`

`package.json`:

```json
{
  "name": "@acme/config",
  "private": true,
  "files": ["tsconfig.base.json"],
  "devDependencies": { "typescript": "catalog:" }
}
```

`tsconfig.base.json`:

```json
{
  "compilerOptions": {
    "target": "ESNext",
    "module": "Preserve",
    "moduleResolution": "bundler",
    "strict": true,
    "noEmit": true,
    "skipLibCheck": true,
    "verbatimModuleSyntax": true,
    "noUncheckedIndexedAccess": true,
    "allowImportingTsExtensions": true
  }
}
```

## `packages/contract`

`package.json` (plain TypeScript, no build; `zod` is the only dependency):

```json
{
  "name": "@acme/contract",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" },
  "dependencies": { "zod": "^4.0.0" }
}
```

`tsconfig.json`:

```json
{ "extends": "../config/tsconfig.base.json", "include": ["src"] }
```

`src/index.ts` (shape of the contract: stable codes, `zod` schema whose messages are the codes, one converter to the result with fields):

```ts
import { z } from "zod";

export const ErrorCode = {
  InvalidEmail: "invalid_email",
  PasswordTooShort: "password_too_short",
  Required: "required",
  InvalidJson: "invalid_json",
  Internal: "internal_error",
} as const;
export type ErrorCode = (typeof ErrorCode)[keyof typeof ErrorCode];

export type ValidationResult<T> =
  { ok: true; value: T } | { ok: false; fields: Record<string, ErrorCode> };

const required = () => z.string({ error: ErrorCode.Required }).min(1, { error: ErrorCode.Required, abort: true });

export const registerSchema = z.object({
  email: required().regex(/^[^@\s]+@[^@\s]+\.[^@\s]+$/, { error: ErrorCode.InvalidEmail }),
  password: required().min(8, { error: ErrorCode.PasswordTooShort }),
});
export type RegisterInput = z.infer<typeof registerSchema>;

/** The only place that turns a `zod` error into the field codes of the API. The typed value never goes along. */
export function validate<T>(schema: z.ZodType<T>, input: unknown): ValidationResult<T> {
  const result = schema.safeParse(input ?? {});
  if (result.success) return { ok: true, value: result.data };
  const fields: Record<string, ErrorCode> = {};
  for (const issue of result.error.issues) fields[issue.path.join(".")] ??= issue.message as ErrorCode;
  return { ok: false, fields };
}

export const validateRegister = (input: unknown) => validate(registerSchema, input);
```

## `apps/api`

`package.json`:

```json
{
  "name": "@acme/api",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "bun --hot src/index.ts",
    "start": "bun src/index.ts",
    "build": "bun build --target=bun --outdir=dist src/index.ts",
    "test": "bun test"
  },
  "dependencies": { "@acme/contract": "workspace:*" },
  "devDependencies": {
    "@acme/config": "workspace:*",
    "typescript": "catalog:",
    "@types/bun": "catalog:"
  }
}
```

`tsconfig.json` (`types` is required for `bun check`):

```json
{
  "extends": "../../packages/config/tsconfig.base.json",
  "compilerOptions": { "types": ["bun"] },
  "include": ["src"]
}
```

## `apps/web` (Next.js on Bun)

`package.json`: scripts `"dev": "bun --bun next dev"` and `"build": "bun --bun next build"`; dependencies `next`, `react`, `react-dom`, and `"@acme/contract": "workspace:*"`; devDependencies `@types/react`, `@types/node`, `typescript: catalog:`, `@types/bun: catalog:`. `next.config.ts` with `transpilePackages: ["@acme/contract"]` (one item per plain TypeScript workspace package that the front end imports). `tsconfig.json` extends the base, with `jsx: "preserve"`, `lib: ["dom", "dom.iterable", "esnext"]`, the `next` plugin, `types: ["bun"]`, and an `include` of `next-env.d.ts`, `app`, and `.next/types/**/*.ts`.

## `bunfig.toml`

Created by `bun fmt --init` (`[fmt]` section, commented out); uncomment only what the project actually decides. Keep the default (isolated) linker.

## `.gitignore`

```
node_modules
dist
.env*
!.env.example
```
