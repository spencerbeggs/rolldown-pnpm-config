---
type: Glossary
title: freeze
description: The single build-time step where Effect runs, validating a plugin author's declared config and emitting `{ base, manifest, name }`.
status: stable
generated:
  by: okfit/claude-code
  at: 2026-12-19T03:30:00Z
sources:
  - id: freeze-impl
    resource: ../../package/src/plugin/freeze.ts
x-okfit-integrity:
  generated:
    body: 62626e59d22b87cb
---

# freeze

`freeze` is the one function in this repository that runs Effect[^freeze-impl].
It takes the plugin author's `PluginConfig`, validates `name` and each
declared field against its pnpm settings catalog Schema, resolves the
`peerDependencyRules.allowedVersionsFromCatalogs` directive and the
catalogs' `families` into concrete entries, refuses the configuration
errors that would otherwise ship silently (removed entry keys,
`overridesFromCatalogs`, a workspace entry no `sync` pair owns), and
returns
`{ base, manifest, name }` — the three values that cross into the bundled,
zero-dependency runtime — plus `warnings`, the deprecated settings the build
and `export` report[^freeze-impl]. A deprecated setting whose successor does the
same thing is stored under that successor.

Nothing to do with `Object.freeze` or JavaScript's object-freezing
semantics — the name refers to fixing a config in place at build time so
the runtime never needs to revalidate it.

See also [base](base.md) and [manifest](manifest.md), the two halves of
`freeze`'s output.

[^freeze-impl]: freeze-impl
