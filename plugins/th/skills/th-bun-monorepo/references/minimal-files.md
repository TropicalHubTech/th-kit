# Arquivos mínimos do monorepo (provados com Bun 1.5.0)

Escopo de exemplo: `@acme`. Troque pelo nome do projeto, em inglês.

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
│   ├── web/        (Next.js sob Bun, só se houver tela)
│   └── worker/     (opcional)
└── packages/
    ├── config/     (tsconfig base)
    ├── contract/   (validadores, tipos e códigos de erro)
    └── db/         (opcional)
```

## `package.json` da raiz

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

Sem `dependencies` na raiz. O script `check:names` só existe quando o projeto tiver o verificador de nomes em português; sem ele, remova a linha.

## `tsconfig.json` da raiz (só referências)

```json
{
  "files": [],
  "references": [
    { "path": "apps/api" },
    { "path": "packages/contract" }
  ]
}
```

Uma entrada por pacote que tem `tsconfig.json`. `bun check` na raiz verifica todos.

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

`package.json` (TypeScript puro, sem build, sem dependência):

```json
{
  "name": "@acme/contract",
  "private": true,
  "type": "module",
  "exports": { ".": "./src/index.ts" }
}
```

`tsconfig.json`:

```json
{ "extends": "../config/tsconfig.base.json", "include": ["src"] }
```

`src/index.ts` (forma do contrato: códigos estáveis, resultado com campo, validador escrito à mão):

```ts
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

export type RegisterInput = { email: string; password: string };

export function validateRegister(input: unknown): ValidationResult<RegisterInput> {
  const fields: Record<string, ErrorCode> = {};
  const data = (input ?? {}) as Record<string, unknown>;
  if (typeof data.email !== "string" || data.email === "") fields.email = ErrorCode.Required;
  else if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(data.email)) fields.email = ErrorCode.InvalidEmail;
  if (typeof data.password !== "string" || data.password === "") fields.password = ErrorCode.Required;
  else if (data.password.length < 8) fields.password = ErrorCode.PasswordTooShort;
  if (Object.keys(fields).length > 0) return { ok: false, fields };
  return { ok: true, value: { email: data.email as string, password: data.password as string } };
}
```

Com muitos validadores, extraia helpers pequenos (`required`, `email`, `minLength`) no próprio pacote; não traga biblioteca de schema.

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

`tsconfig.json` (o `types` é obrigatório para o `bun check`):

```json
{
  "extends": "../../packages/config/tsconfig.base.json",
  "compilerOptions": { "types": ["bun"] },
  "include": ["src"]
}
```

## `apps/web` (Next.js sob Bun)

`package.json`: scripts `"dev": "bun --bun next dev"` e `"build": "bun --bun next build"`; dependências `next`, `react`, `react-dom` e `"@acme/contract": "workspace:*"`; devDependencies `@types/react`, `@types/node`, `typescript: catalog:`, `@types/bun: catalog:`. `next.config.ts` com `transpilePackages: ["@acme/contract"]` (um item por pacote TypeScript puro do workspace que o front importa). `tsconfig.json` estende a base, com `jsx: "preserve"`, `lib: ["dom", "dom.iterable", "esnext"]`, plugin `next`, `types: ["bun"]` e `include` de `next-env.d.ts`, `app` e `.next/types/**/*.ts`.

## `bunfig.toml`

Criado por `bun fmt --init` (seção `[fmt]`, comentada); descomente só o que o projeto realmente decidir. Mantenha o linker padrão (isolado).

## `.gitignore`

```
node_modules
dist
.env*
!.env.example
```
