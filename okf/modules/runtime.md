---
type: Module
title: Runtime
description: The zero-dependency pnpmfile runtime — createHooks, the strategy table, and enforcement.
resource: ../../package/src/runtime
x-okfit-kind: package
status: stable
generated:
  by: okfit/claude-code
  at: 2026-12-19T04:07:09Z
sources:
  - id: runtime-index
    resource: ../../package/src/runtime/index.ts
  - id: runtime-types
    resource: ../../package/src/runtime/types.ts
  - id: runtime-enforcement
    resource: ../../package/src/runtime/enforcement.ts
  - id: runtime-ctx
    resource: ../../package/src/runtime/ctx.ts
  - id: strategies-table
    resource: ../../package/src/runtime/strategies/table.ts
  - id: runtime-declared
    resource: ../../package/src/runtime/declared.ts
  - id: override-keys
    resource: ../../package/src/runtime/override-keys.ts
x-okfit-integrity:
  generated:
    body: 2949abc75cf3a548
---

# Runtime

## Boundary

`createHooks(base, manifest, name)` (`@public`, `package/src/runtime/index.ts`)
returns `{ updateConfig }` — the whole surface pnpm's pnpmfile loader
calls.[^runtime-index] It is bundled with zero external dependencies:
`EnforcementError` is deliberately a plain `Error` subclass rather than an
Effect tagged error so it survives bundling (`package/src/runtime/enforcement.ts:11`).[^runtime-enforcement]
`createHooks` takes a required third `name: string` parameter and tags
every warning box `[<name>]` on its first line. This module receives only
the plain-data `{ base, manifest, name }` contract the
[plugin-engine](plugin-engine.md) emits — it never runs Effect and never
reads the plugin's source config. It does read the consumer's
`pnpm-workspace.yaml`, pnpm's global `config.yaml` and the environment, to
learn which settings the consumer declares.

## What crosses the boundary

At install time, `updateConfig(config)` (`package/src/runtime/index.ts`)
builds the strategy table from `manifest`, resolves the per-install `ctx`
once, then for each manifest field: runs its named strategy against
`base[field]` and the local config's value (none when that value is only a
default pnpm filled in, see below), applies any data-driven refine
(for example `excludeByRepo` on `publicHoistPattern`, resolved via
`resolveRootName`, both in `package/src/runtime/ctx.ts:12,39`),[^runtime-ctx]
applies enforcement, and accumulates divergences for the two warning boxes
— all before returning the merged config to pnpm. `Enforcement`
(`"absent" | "warn" | "error"`, `package/src/runtime/types.ts`) and
`Divergence` (`package/src/runtime/types.ts`, carrying `kind: "override"
| "security"`, `managedValue`, `localValue`) are the stable contract every
strategy and the enforcement step share.[^runtime-types]

## What lives inside

A strategy is a pure `(base, local, ctx, options?) => { merged, divergences }`, where `options` is the field's `ManifestEntry.options` —
strategies only *detect* divergences and classify each by `kind`; they
never decide the response. Strategies live under `strategies/` (`arrays.ts`,
`maps.ts`, `overrides.ts`, `scalar.ts`, `catalogs.ts`), grouped by kind and
keyed by name in `strategies/table.ts`; `sectionMerge` (in `arrays.ts`) merges a
settings section such as `audit` or `update` by unioning its list keys and
letting the consumer's scalar keys win; the `catalogs` strategy reads
`options.exactCatalogs` (the catalogs carrying a derived `<name>:exact`) so a
local override of `<name>.<pkg>` naming a single version re-derives
`<name>:exact.<pkg>` (an explicit local `<name>:exact` entry wins; a range
naming no single version, per the zero-dependency `single-version.ts`, leaves
it at its managed value), and notes in the override divergence what
`<name>:exact` and `<name>:peers` did; the manifest references a strategy
by name, so the build emits no strategy code — the runtime owns every
implementation.[^strategies-table] The response — routing `warn`
divergences to the override or security console box by `kind`, throwing
`EnforcementError` on `error`, staying silent on `absent` — lives in
`applyEnforcement` (`package/src/runtime/enforcement.ts:25,33`).[^runtime-enforcement]

The `overrides` strategy reads `options.generated`, the keys a catalog family
generated. `yieldGenerated` (`override-keys.ts`) drops such a key when the
consumer has an untyped or `:prod` key for the same edge and ranges, reported as
an override divergence, and makes it untyped beside an untyped key with another
range, which is no divergence. The build and `export` call the same function, so
there is one rule.[^override-keys] It parses selectors itself, since the runtime
has no dependencies; a test holds the parser to the kit's `OverrideKey`.

pnpm hands the hook its own defaults as if they were set. `isPrefilled` treats
an incoming value as unset when it equals one of the field's `prefilled`
defaults and no source declares the setting, so the managed value
applies.[^runtime-index] `declared.ts` answers what is declared: a line scanner,
not a YAML parser, because the runtime has no dependencies.[^runtime-declared]
When it cannot be sure about the workspace file (a flow-style root, a root
`<<`, an `include`, several documents) every incoming value is kept; a global
file it cannot scan counts as declaring every key. An empty merge result is
returned only when it replaces such a default. See
[managed values beat pre-filled defaults](../decisions/managed-values-beat-prefilled-defaults.md).

There is deliberately no catch-and-fall-back-to-local guard: an
`error`-enforced divergence must propagate and fail the install — the
rationale is recorded inline at the top of `package/src/runtime/index.ts`.[^runtime-index]
`package/src/runtime/warnings.ts` formats the two `name`-tagged warning
boxes.

See [detection-separated-from-response](../decisions/detection-separated-from-response.md)
and [effect-at-build-time-only](../decisions/effect-at-build-time-only.md).

[^runtime-index]: runtime-index
[^runtime-types]: runtime-types
[^runtime-enforcement]: runtime-enforcement
[^runtime-ctx]: runtime-ctx
[^strategies-table]: strategies-table
[^runtime-declared]: runtime-declared
[^override-keys]: override-keys
