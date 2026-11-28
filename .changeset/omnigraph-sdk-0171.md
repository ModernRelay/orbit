---
'@modernrelay/orbit-omnigraph': patch
---

Upgrade the OmniGraph SDK to 0.17.1 and qualify export and stored-query search against server 0.17.1, retaining HTTP contract 0.14. Regenerate wire fixtures from the released server and exercise authenticated graph policy and the browser proxy in the live integration gate. Separate adapter export/search checks preserve warning-free loading on exact server releases 0.14.0 and 0.15.0 with the new SDK. Other server releases produce a warning rather than a version-only rejection.
