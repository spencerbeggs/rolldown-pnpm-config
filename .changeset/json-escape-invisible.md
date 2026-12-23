---
"rolldown-pnpm-config": patch
---

## Bug Fixes

* `upgrade --format json` and `sync --format json` now write invisible and text-reordering characters found in paths, package or catalog names and error messages as `\uXXXX`, so nothing in the output can hide or reorder what a reader sees. A JSON parser reads back the same values.
