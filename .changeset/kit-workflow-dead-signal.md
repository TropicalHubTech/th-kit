---
"@tropicalhub/kit-workflow": patch
---

`deliverSignal` tries again a delivery that had run out of attempts. Before, the dead job still owned the key, so every repeat of the webhook was dropped and the signal never reached the run.
