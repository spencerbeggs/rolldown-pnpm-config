---
"rolldown-pnpm-config": patch
---

## Refactoring

* `export` and `preview` read the first pnpm version that accepts the nested `overrides` and `catalog` forms (12.24.0) from the `@effected/pnpm` settings catalog instead of a constant kept in this package. The files they write are unchanged.
