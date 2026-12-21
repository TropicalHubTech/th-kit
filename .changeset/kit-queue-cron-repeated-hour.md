---
"@tropicalhub/kit-queue": patch
---

Fixed: in a time zone whose clocks go back, a schedule with chosen hours (`30 1 * * *`) fired in both passes of the repeated hour, so the job ran twice that night. It now fires in the first one only; a schedule for every hour still fires in both. Time zones without daylight saving are not affected.
