---
paths:
  - "**/*.tsx"
  - "**/*.jsx"
  - "**/*.scss"
  - "**/*.css"
---

# Interface: automatic reminder (full rules in the `th-ui-screens` skill)

When creating or editing a screen, component or style, invoke the `th-ui-screens` skill and read the reference on the subject before acting. In short:

- `components/ui/**` holds only generic primitives (reusable in any product, importing neither feature nor brand); page structure goes in `components/layout/**` and what belongs to a feature in `features/<x>/components/**`; in doubt, it does not go in `ui`.
- No raw HTML tag outside `components/ui/**`: compose primitives (`Box`, `Stack`, `Text`, `Heading`, `Button`...). Check: `grep -rnE "<(div|span|p|h[1-6]|ul|ol|li|a|section|article|header|footer|nav|main|aside|label|img|button|input|select|textarea|table|form)[ >/]" src --include=*.tsx | grep -v "components/ui/"` must come back empty.
- SCSS with tokens, never Tailwind; `page.tsx` and `layout.tsx` always Server Components; icons only from Huge Icons, with the name resolved by the `hugeicons` MCP (never from memory).
- New visuals go through the `designer`; complete states; `transition` by token and `prefers-reduced-motion`.
- Before delivering, screenshots on desktop, tablet and phone, light and dark, checked against the 25 rules of `references/visual-refinement.md` (corners by size, spacing 4, 8, 12, 16, 24, 32 and 48, one starting line, one focus per area, icon without a background).
- Form: error per field in real time, without layout jump; required fields marked; useful placeholder.
- A known brand (product, service, company, operating system, file type) always shows its own logo next to the name; a screen that is only text in equal boxes is unfinished ("Care" in `references/visual-refinement.md`).
- No AI look: one filled button per screen, each fact once, badge only for the exception; no colored strip on the left edge, no sparkle to say AI, no data joined by a middle dot, no eyebrow above every title, no slogan or invented number (`references/visual-clutter.md` and `references/screen-copy.md`).
- A photo or logo a person uploads goes through the treatment of the `th-photos` skill before it is saved; the screen asks for no crop, ratio or format.
