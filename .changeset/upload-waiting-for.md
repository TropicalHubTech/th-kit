---
"@tropicalhub/kit-upload": minor
---

An upload that waits says for what: `waitingFor` is `connection` when no answer came and `server` when one came and said to come back, and null in any other status.

- **Changes behaviour.** Without a network (`navigator.onLine` is false) the client waits for as long as it takes. It used to count those failures too and give up after a little over a minute, leaving the person to press "try again". `isOnline` in the options says it where there is no `navigator.onLine`, as in React Native.
- `ClientUpload` has one more field, `waitingFor`: whoever builds one by hand adds it.

Size budget rises: `/client` 7.7 to 7.85 KB gzip.
