---
type: Interface
title: "{ base, manifest, name } contract"
description: The plain-data payload that crosses from build time into the bundled zero-dependency runtime.
resource: ../../package/src/runtime/index.ts
x-okfit-kind: api
status: stable
generated:
  by: okfit/claude-code
  at: 2026-12-19T04:07:09Z
sources:
  - id: runtime-index
    resource: ../../package/src/runtime/index.ts
  - id: runtime-types
    resource: ../../package/src/runtime/types.ts
  - id: warnings-ts
    resource: ../../package/src/runtime/warnings.ts
tags:
  - architecture
x-okfit-integrity:
  generated:
    body: 0242842bd60910d4
---

# { base, manifest, name } contract

## What a consumer gets

This is the only thing that crosses from build time into the bundled
runtime — the boundary that must stay stable. It is three plain-data
values:

- `base: Base` (`Record<string, unknown>`, `package/src/runtime/types.ts`)
  — field name to frozen value.[^runtime-types]
- `manifest: Manifest` (`Record<string, ManifestEntry>`,
  `package/src/runtime/types.ts`) — field name to `{ strategy,
  enforcement, options? }`.[^runtime-types] The `catalogs` entry's options
  may carry `exactCatalogs: string[]`, the catalogs with a derived
  `<name>:exact`; a base frozen without it still merges, re-deriving nothing.
  A field pnpm fills with a fixed default carries three more options:
  `prefilled` (the defaults pnpm may hand over), `declaredAs` (every spelling
  that declares the setting) and `declaredSources` (`global`, `env`: where
  pnpm reads it besides `pnpm-workspace.yaml`).[^runtime-types] A manifest
  without them treats every incoming value as the consumer's.
  The `overrides` entry may carry `generated: string[]`, the keys of
  `base.overrides` a catalog family generated. A consumer's key for the same
  edge replaces those; without the option every managed key is merged as
  written.
- `name: string` — the validated, non-empty config-dependency identifier.

`createHooks(base, manifest, name)` (`package/src/runtime/index.ts`)
returns `{ updateConfig }`, the runtime's install-time entry
point.[^runtime-index] `createHooks` is `@public` and requires all three
arguments; the third, `name`, is a required parameter, so any external
caller built against a two-argument `createHooks` is broken by this
contract.[^runtime-index]

## What stays stable

- `base` never contains a `catalog` key and `base.overrides` is always the flat
  map: the nested forms are desugared at build time, so the default catalog
  ships as `catalogs.default`. See
  [kit-catalog-decides-support](../decisions/kit-catalog-decides-support.md).
- `base` holds the successor of a deprecated setting that converts (`audit`,
  `update`, `sideEffectsCache`), never the deprecated key.
- The hook returns `overrides` flat on every pnpm major, never as
  `{ rules, unused }`.
- `base` and `manifest` carry no Effect, no functions, and nothing but
  serializable data — `Base` and `Manifest` are plain `Record` types
  (`package/src/runtime/types.ts`).[^runtime-types]
- `manifest`'s per-field `ManifestEntry.strategy` names a strategy by
  string key (`package/src/runtime/types.ts`), looked up in
  `STRATEGY_TABLE` at `package/src/runtime/index.ts`, so the build
  emits no strategy code itself.[^runtime-index]
- `name` is tagged onto every warning box `createHooks` prints, as
  `[<name>]` on the first line (`package/src/runtime/warnings.ts:21,49`).[^warnings-ts]
- The bundled artifact importing only this contract — nothing from
  Effect — is what keeps consumer installs dependency-free; see
  [effect-at-build-time-only](../decisions/effect-at-build-time-only.md).

## What is not part of the promise

How `base` and `manifest` are produced — the `freeze` validation step
(`package/src/plugin/freeze.ts`), the catalog schemas, the
deprecation warnings `freeze` also returns, and the catalog and `peerDependencyRules` special-casing — is build-time
machinery, not part of this contract. A consumer of the runtime only ever
sees the three plain values.

[^runtime-index]: runtime-index
[^runtime-types]: runtime-types
[^warnings-ts]: warnings-ts
