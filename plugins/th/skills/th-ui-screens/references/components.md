## Componentes: composição `Name.Root` com Context, uma pasta por componente

Vale para todo projeto React/Preact/Next.js, novo ou em andamento **se usa CSS Modules/SCSS ou CSS puro e não tem outro padrão consolidado**. Modelo vivo: o `Button` já existente do projeto em `components/ui/button/` (Context, Root, partes, módulo SCSS, barrel). Consulte-o antes de criar um componente novo; se o projeto ainda não tiver um, use a árvore abaixo.

```
components/ui/button/
  ButtonContext.ts     contexto + hook useButtonContext
  ButtonRoot.tsx       elemento principal; guarda estado e provê o contexto
  ButtonIcon.tsx       partes (Icon, Label, Spinner...), uma por arquivo
  ButtonLabel.tsx
  button.module.scss   todo o estilo (classes: root, icon, label...)
  index.ts             barrel: objeto com as partes + tipos exportados
```

1. **Composição, não props gigantes:** `<Button.Root variant="primary"><Button.Icon icon={x} /><Button.Label>Buscar</Button.Label></Button.Root>`, nunca `<Button icon="x" label="..." loading />`.
2. **`<Name>Context.ts`:** `"use client";`, `createContext` com padrão seguro, interface `<Name>ContextValue` exportada e hook `use<Name>Context`. Só o estado que as partes leem.
3. **`<Name>Root.tsx`:** `"use client";`, `<Name>RootProps` estendendo os atributos nativos, JSDoc curto nas props próprias, tipos de variante/tamanho exportados. **React 19:** `ref` como prop comum (sem `forwardRef`), `<NameContext value={...}>` (sem `.Provider`). Padrões nos parâmetros, `...rest` ao elemento, `className` com `cx(styles.root, className)`, `type="button"` por padrão. Variante, tamanho e estado vão ao DOM como `data-*` (`data-variant`, `data-size`, `data-loading`), com acessibilidade explícita: ocupado é `aria-busy` com `aria-disabled`, nunca `disabled`, para o foco não cair no `body` (`states-and-keyboard.md`); `disabled` só no que está indisponível de fato.
4. **Partes:** pequenas, leem o contexto pelo hook, `<Name><Part>Props` próprio, JSDoc de uma linha ("Renders only while the root is loading"). Só levam `"use client";` as que usam hook, estado ou evento.
5. **`<name>.module.scss`:** **tokens** (`var(--space-4)`, `var(--radius-sm)`), nunca cor ou espaçamento solto; variante e estado por atributo (`&[data-variant="primary"]`, `&[data-loading]`); `:focus-visible` com anel; `:hover` dentro de `@media (hover: hover)`; `:disabled` tratado; `prefers-reduced-motion` respeitado. Um módulo por componente, compartilhado por Root e partes.
6. **`index.ts`:** reexporta tipos (`export type { ButtonRootProps, ButtonSize, ButtonVariant } from "./ButtonRoot";`) e exporta **um objeto** `export const Button = { Root, Icon, Label, Spinner };`. Uso: `import { Button } from "@/components/ui/button";`.
7. **`cx`** em `lib/cx.ts` (ignora falsy), a menos que o projeto use outra lib de classe.
8. Componentes de tela seguem o mesmo molde em `features/<feature>/components/<name>/` (`ItemsStep.Root`, `ItemsStep.Search`); o `Root` pode ser o único Client Component.
9. **Quando não aplicar (diga o que escolheu):** projeto com biblioteca consolidada (shadcn/ui, MUI) ou padrão próprio e muito código: mantenha a ideia (`Name.Root` + partes + Context) no estilo do projeto, sem refatoração em massa; componente antigo só migra quando eu já estiver mexendo nele ou em lote pedido. Em dúvida, pergunte uma vez ao usuário, citando o que viu.

## Next.js, estilo e gerenciador

- **Páginas sempre Server Components.** Nunca `"use client"` em `page.tsx`, `layout.tsx`, `loading.tsx` nem em arquivo de rota que seja a página. Estado, efeito, evento, React Query e API do navegador vão para **componentes de conteúdo** (`components/...`), só eles com `"use client"`; a página os renderiza passando o que o servidor buscou. Projeto antigo: ao mexer na página, extraia o conteúdo e deixe a página server, sem refatoração em massa. `"use client"` em página é must-fix.
- **Estilo: sempre SCSS (CSS Modules), nunca Tailwind.** Projeto novo sem Tailwind (`create-next-app` sem `--tailwind`), com `sass`, `*.module.scss` por componente e `globals.scss` com tokens. Esta regra vence a exceção "Tailwind" da regra de componentes. Projeto que já usa Tailwind: não migrar; código novo segue o padrão dele, e avise a divergência em uma linha.
- **Bun e monorepo:** o front novo é `apps/web` dentro do monorepo Bun (skill `th-bun-monorepo`), nunca um repositório solto. Next.js é a única parte da stack que não é nativa do Bun, porque o Bun não tem SSR nem Server Components; ele roda sob o Bun (`bun --bun`), com `bun install`, `bun add`, `bun run dev|build` e só `bun.lock`. Contrato, validação e tipos vêm do pacote de contrato do monorepo. Projeto existente em npm/pnpm ou em repositório separado: não migrar sozinho; avise em uma linha.
