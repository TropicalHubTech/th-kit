---
"@tropicalhub/kit-workflow": minor
---

An agent stage's `skip` may also land on a gate stage, when the gate reviews nothing the jump passes over (a gate without `reviews` included). No approval comes with the jump: the gate treats it as any arrival, so it waits for its own decision, or takes `onNotRecommended` when `requireRecommendation` finds no recommendation. Upgrade every process that reads the log before declaring such a jump: 0.2.0 refuses a log whose jump landed on a gate, so there is no rolling back to it once one is written.
