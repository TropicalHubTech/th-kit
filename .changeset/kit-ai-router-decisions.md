---
"@tropicalhub/kit-ai": minor
---

Several providers behind one, and models that decide. `createModelRouter` (`@tropicalhub/kit-ai/router`) names routes, each with the models that serve it in order of preference; it is a plain `AiProvider`, moves to the next target only when nothing was charged, lets one that failed rest, and prices a reservation by the dearest model of the route. An assistant may name its model or route in `defineAssistant({ model })`; the admin's switch still wins, and without it nothing changes. `@tropicalhub/kit-ai/decisions` answers closed questions (`yesNo`, `choice`, `score`) with probabilities: `createSystemOneProvider` for TypeSafe's Jev and servers of the same dialect, `createModelDecider` for a language model answering the same questions, `createFallbackDecider` and `createFakeDecider`.
