---
"@tropicalhub/kit-ai": patch
---

A `createScreen` rule whose pattern has the `g` flag now refuses the same text every time. Before, the pattern kept its position between calls, so every other attempt passed the screen and reached the paid call.
