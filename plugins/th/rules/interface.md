---
paths:
  - "**/*.tsx"
  - "**/*.jsx"
  - "**/*.scss"
  - "**/*.css"
---

# Interface: lembrete automático (regras completas na skill `th-ui-screens`)

Ao criar ou editar tela, componente ou estilo, invoque a skill `th-ui-screens` e leia a referência do assunto antes de agir. Em resumo:

- `components/ui/**` só guarda primitivo genérico (reutilizável em qualquer produto, sem importar feature nem marca); estrutura de página vai em `components/layout/**` e o que é de uma funcionalidade em `features/<x>/components/**`; na dúvida, não vai para `ui`.
- Nenhuma tag HTML crua fora de `components/ui/**`: compor primitivos (`Box`, `Stack`, `Text`, `Heading`, `Button`...). Conferência: `grep -rnE "<(div|span|p|h[1-6]|ul|ol|li|a|section|article|header|footer|nav|main|aside|label|img|button|input|select|textarea|table|form)[ >/]" src --include=*.tsx | grep -v "components/ui/"` deve voltar vazio.
- SCSS com tokens, nunca Tailwind; `page.tsx` e `layout.tsx` sempre Server Components; ícones só Huge Icons, com o nome resolvido pelo MCP `hugeicons` (nunca de memória).
- Visual novo passa pelo `designer`; estados completos; `transition` por token e `prefers-reduced-motion`.
- Antes de entregar, fotos no computador, no tablet e no celular, claro e escuro, conferidas pelas 25 regras de `references/visual-refinement.md` (cantos por tamanho, espaços 4, 8, 12, 16, 24, 32 e 48, uma linha de partida, um foco por área, ícone sem fundo).
- Formulário: erro por campo em tempo real, sem salto de layout; obrigatório indicado; placeholder útil.
- Sem cara de IA: um botão cheio por tela, cada fato uma vez, selo só na exceção; nada de filete colorido na borda esquerda, faísca para dizer IA, dados unidos por ponto no meio, sobretítulo em cada título, slogan ou número inventado (`references/visual-clutter.md` e `references/screen-copy.md`).
- Foto e logo que a pessoa manda passam pelo tratamento da skill `th-photos` antes de gravar; a tela não pede recorte, proporção nem formato.
