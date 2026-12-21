---
"@tropicalhub/kit-ai": patch
---

The leak and link checks of an answer now also run on its decoded text. Before, they read only the raw JSON, so a link, a piece of the rules or the control code that the model wrote with JSON escapes (`https:\/\/`, `\u003c`, words joined by `\n`) passed and reached the person. Such an answer is refused with `invalid_output`, like the plain one.
