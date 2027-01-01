## Components: `Name.Root` composition with Context, one folder per component

This applies to every React/Preact/Next.js project, new or ongoing, **if it uses CSS Modules/SCSS or plain CSS and has no other established standard**. Living model: the project's existing `Button` in `components/ui/button/` (Context, Root, parts, SCSS module, barrel). Check it before creating a new component; if the project does not have one yet, use the tree below.

```
components/ui/button/
  ButtonContext.ts     context + useButtonContext hook
  ButtonRoot.tsx       main element; holds state and provides the context
  ButtonIcon.tsx       parts (Icon, Label, Spinner...), one per file
  ButtonLabel.tsx
  button.module.scss   all the styling (classes: root, icon, label...)
  index.ts             barrel: object with the parts + exported types
```

1. **Composition, not giant props:** `<Button.Root variant="primary"><Button.Icon icon={x} /><Button.Label>Buscar</Button.Label></Button.Root>`, never `<Button icon="x" label="..." loading />`.
2. **`<Name>Context.ts`:** `"use client";`, `createContext` with a safe default, exported `<Name>ContextValue` interface and `use<Name>Context` hook. Only the state the parts read.
3. **`<Name>Root.tsx`:** `"use client";`, `<Name>RootProps` extending the native attributes, short JSDoc on its own props, exported variant/size types. **React 19:** `ref` as a regular prop (no `forwardRef`), `<NameContext value={...}>` (no `.Provider`). Defaults in the parameters, `...rest` to the element, `className` with `cx(styles.root, className)`, `type="button"` by default. Variant, size and state go to the DOM as `data-*` (`data-variant`, `data-size`, `data-loading`), with explicit accessibility: busy is `aria-busy` with `aria-disabled`, never `disabled`, so focus does not fall to `body` (`states-and-keyboard.md`); `disabled` only on what is actually unavailable.
4. **Parts:** small, read the context through the hook, their own `<Name><Part>Props`, one-line JSDoc ("Renders only while the root is loading"). Only those that use a hook, state or event take `"use client";`.
5. **`<name>.module.scss`:** **tokens** (`var(--space-4)`, `var(--radius-sm)`), never a loose color or spacing value; variant and state by attribute (`&[data-variant="primary"]`, `&[data-loading]`); `:focus-visible` with a ring; `:hover` inside `@media (hover: hover)`; `:disabled` handled; `prefers-reduced-motion` respected. One module per component, shared by Root and parts.
6. **`index.ts`:** re-exports types (`export type { ButtonRootProps, ButtonSize, ButtonVariant } from "./ButtonRoot";`) and exports **one object** `export const Button = { Root, Icon, Label, Spinner };`. Usage: `import { Button } from "@/components/ui/button";`.
7. **`cx`** in `lib/cx.ts` (ignores falsy values), unless the project uses another class library.
8. Screen components follow the same mold in `features/<feature>/components/<name>/` (`ItemsStep.Root`, `ItemsStep.Search`); the `Root` can be the only Client Component.
9. **When not to apply (say what you chose):** a project with an established library (shadcn/ui, MUI) or its own pattern and a lot of code: keep the idea (`Name.Root` + parts + Context) in the project's style, with no bulk refactoring; an old component migrates only when you are already touching it or in a requested batch. When in doubt, ask the user once, citing what you saw.

## Next.js, styling and package manager

- **Pages are always Server Components.** Never `"use client"` in `page.tsx`, `layout.tsx`, `loading.tsx` or in a route file that is the page. State, effects, events, React Query and browser APIs go into **content components** (`components/...`), only they with `"use client"`; the page renders them, passing what the server fetched. Old project: when touching a page, extract the content and leave the page as a server component, with no bulk refactoring. `"use client"` on a page is must-fix.
- **Styling: always SCSS (CSS Modules), never Tailwind.** A new project without Tailwind (`create-next-app` without `--tailwind`), with `sass`, `*.module.scss` per component and `globals.scss` with tokens. This rule overrides the "Tailwind" exception in the component rule. A project that already uses Tailwind: do not migrate; new code follows its standard, and report the divergence in one line.
- **Bun and monorepo:** a new frontend is `apps/web` inside the Bun monorepo (`th-bun-monorepo` skill), never a standalone repository. Next.js is the only part of the stack that is not Bun-native, because Bun has no SSR or Server Components; it runs under Bun (`bun --bun`), with `bun install`, `bun add`, `bun run dev|build` and only `bun.lock`. Contract, validation and types come from the monorepo's contract package. An existing project on npm/pnpm or in a separate repository: do not migrate on your own; report it in one line.
