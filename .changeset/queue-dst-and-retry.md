---
"@tropicalhub/kit-queue": patch
---

Fixed: a cron schedule for midnight skipped the midnight after the day daylight saving starts (`0 0 * * 1` in New York missed the Monday after the change). A recurring tick whose enqueue failed because the database was away was lost until the next interval, a whole day for a daily job: it is now tried again, 5 seconds later and then with longer waits up to a minute, and the tick's idempotency key keeps it to one job.
