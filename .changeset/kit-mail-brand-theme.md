---
"@tropicalhub/kit-mail": minor
---

The mail layout takes the face of the app. `mailLayout` accepts a `logo` (an image with required `alt`, a size, an optional dark version and link), a `hero` (the opening title and line, in a colored header band or on the page) and a `footer`. The theme gains a heading font, link, line and code colors, a header band, colors for text right on the page, card and button radius, a button gradient painted over the solid `accent` (which Outlook shows), web font stylesheets as a bonus, and `dark` colors that switch the mail to `color-scheme: light dark` for the clients that honor it. New blocks: `items` (rows with a title, a line, a quote and a text link) and a level-2 `heading`; `button` can print its link written out with `fallbackText`. Every new text is escaped, every new link passes `safeUrl`, and a theme value that could close a style is refused. A mail that passes none of it looks as before.
