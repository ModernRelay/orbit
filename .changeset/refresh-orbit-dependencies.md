---
'@modernrelay/orbit-core': patch
'@modernrelay/orbit-engine-cosmos': patch
---

Update the core store to Zustand 5.1.0 and the graph renderer to Cosmos 3.6.1. The renderer uses luma.gl 9.3.6, the latest version within Cosmos's supported peer range.

Preserve center-based lasso selection while retaining footprint overlap for rectangle culling. Cosmos 3.6 removes the simulation's space-size boundary and changes force behavior, so layouts may settle differently.
