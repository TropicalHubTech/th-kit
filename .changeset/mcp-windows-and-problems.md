---
"@tropicalhub/kit-mcp": patch
---

The count of calls per caller no longer starts over for everybody when more than 10,000 callers show up in a minute: the one seen longest ago leaves, and a caller that keeps calling keeps its count. A call with many schema problems is answered with the first 20 and how many more there are. The body limit counts bytes also when the request declares its length.
