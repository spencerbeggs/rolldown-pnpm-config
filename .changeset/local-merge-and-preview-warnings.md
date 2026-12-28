---
"rolldown-pnpm-config": patch
---

## Bug Fixes

* `export` no longer drops the overrides already in `pnpm-workspace.yaml` when the plugin manages none and `local.overrides` uses `union`, `merge` or `difference`; the directive now acts on the file's own map
* A `difference` on `local.overrides` or `local.catalogs` that lists names (`value: ["a"]`) removes only those entries, where it used to drop every managed one
* `local.catalogs` accepts a plain `{ package: range }` map without a type error, and a `{ packages }` declaration there is exported as a catalog pnpm can read. Exporting again repairs a file the old output broke. Remove any `// @ts-expect-error` added to work around the old type
* `preview` prints the deprecation warnings that the build and `export` print, on stderr
