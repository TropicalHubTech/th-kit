---
"@tropicalhub/kit-hubspot": patch
---

`associations.batchList` now counts its limit of 1000 pages per record. Before, all the records of the call shared it, so a call with 1000 records that each had a second page failed with "the listing passed 1000 pages", although every one of them could be read.
