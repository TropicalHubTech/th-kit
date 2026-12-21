---
"@tropicalhub/kit-realtime": patch
---

Fixed: when a channel name fitted two declarations (`room:<key>` public and `room:<key>-staff` for administrators, with a key shape that allows the dash), the one declared first decided who could subscribe, so the wider rule could open the narrower channel. The longest prefix plus suffix now wins, whatever the order. Applications whose formats do not overlap see no change; with overlapping formats, a key of the wider format that ends like the narrower one is now authorised by the narrower rule.
