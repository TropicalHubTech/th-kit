---
"@tropicalhub/kit-ai": minor
---

Added middleware hooks around model and tool calls (`AnswerDeps.middleware` / `runToolLoop`), the typed `schema` builder (`string/integer/number/boolean/enum/array/nullable/object` with `parse`/`parseJson`) and `createClassifier` in `/decisions` for yes/no, choice and score over a decision provider or any model provider/router.
