# Rethinking the design of an existing app

Swapping color values is the easy part, and on its own it delivers the old app painted green. Rethinking means looking at each screen with the question "what did the person come here to do?" and using the new brand to answer it better.

## 1. See before touching

- Run the app and capture every screen in light, dark, and on a phone, with real data: full, empty, with an error, with huge text. It is the proof of the before.
- Survey: token file, fonts, logo and icons, email theme, colors written outside the tokens, duplicated components, screens that depart from the pattern of the others.
- Read the repository's visual rules. A decision recorded by the owner (sidebar model, empty screen drawing, a signal specific to the product) stays, until they change it.
- Write one line per screen saying what the person does there and what gets in the way today.

## 2. Separate three sizes of change

| Layer | What it is | Who decides |
|---|---|---|
| Skin | Tokens, fonts, logo, leaf, button, email, browser icon | Apply it |
| Form | Hierarchy, spacing, density, surfaces, header, components | Designer proposes, the person sees and approves it on a screen |
| Flow | What appears, in what order, on which screen | The person's decision, with options and a recommendation |

Do not mix them. A skin delivery does not reorganize menus, and a flow change does not sneak into the skin.

## 3. Show directions before applying

Pick the two or three most used screens and build three to five directions on them, with real data, on a page the person opens and compares. The directions differ in idea (density, weight of the green surface, role of the leaf, hierarchy), not in color shade. All of them comply with `references/app.md`. Recommend one and say why. Apply only after the choice.

## 4. Apply in order

1. **Tokens and fonts,** keeping the app's names. Make the "old role, new role" table first; a role without a match signals a token that should not exist or a missing role.
2. **Brand:** logo, leaf, browser icon, sharing image, emails.
3. **Primitives:** button, field, menu, dialog, tag, table. Fixed here, it is fixed on every screen.
4. **Structure:** sidebar, page header, panel.
5. **Screens,** from the most used to the least, each with its before and after.

Each step leaves the whole app coherent and can ship on its own. Half new and half old on the same screen does not ship.

## 5. What must not be lost

- Shortcuts, focus, screen reader, drafts, real time, and reduced motion.
- The texts: a visual change does not rewrite messages.
- The identifiers the tests use.
- The meaning of colors: if green meant "resolved", daily users read the color before the word. If it changed, keep the label and icon.

## 6. Done when

- The verification in `references/app.md` passes.
- No leftover of the old identity: search for the old hex values, fonts, and logo files in the code, the emails, and the documents the app generates.
- The before and after of the main screens are side by side, and the person who decides has seen them.
