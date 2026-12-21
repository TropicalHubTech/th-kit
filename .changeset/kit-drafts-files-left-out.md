---
"@tropicalhub/kit-drafts": patch
---

Fixed: a `File`, `Blob` or list of files in a field that the form had not put in `exclude` was kept as `{}` and restored in the place of the file, so the form drew and sent an attachment that did not exist. Those values are now left out of the draft, as documented, and the form keeps its own.
