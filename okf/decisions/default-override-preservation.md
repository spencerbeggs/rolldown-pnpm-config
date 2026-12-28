---
type: Decision
title: Default override preservation
description: "Every export run preserves file:/link:/workspace:/portal: override entries by default, and keeps the file's overrides whole when nothing manages them, making the safe behavior opt-out rather than opt-in."
status: stable
generated:
  by: okfit/claude-code
  at: 2026-12-28T20:39:07Z
sources:
  - id: effective-ts
    resource: ../../package/src/cli/effective.ts
  - id: local-merge-ts
    resource: ../../package/src/cli/local-merge.ts
tags:
  - architecture
verified:
  - by: human:spencer
    at: 2026-10-27T16:21:39Z
  - by: human:spencer
    at: 2026-11-25T19:21:37Z
  - by: human:spencer
    at: 2026-12-19T19:55:20Z
  - by: human:spencer
    at: 2026-12-28T20:39:07Z
x-okfit-integrity:
  generated:
    body: 9e996fe9c3a29e71
  verified:
    by: human:spencer
    at: 2026-12-28T20:39:07Z
    content: ccc0d138bb96892e
    resources:
      '../../package/src/cli/effective.ts': ec4c6dab5dc6c5cf
      '../../package/src/cli/local-merge.ts': 34dda20cce37e4e8
---

# Default override preservation

## Context

`overrides` is a managed top-level field in the exported
`pnpm-workspace.yaml`, so a naive overlay would replace it wholesale on
every write. An existing `overrides` entry such as
`rolldown-pnpm-config: file:/…/pkg` — a local pnpm link a developer relies
on — would then be silently dropped the next time `export` ran, even
though nothing in the plugin's own config asked for that entry to be
removed.

## Decision

The default-preserve step for `overrides` runs on every `export`, not only
when `local.overrides` is explicitly configured, making the safe behavior
opt-out rather than opt-in. `effectiveManaged`
(`package/src/cli/effective.ts`) always puts `overrides` in its working field
set, even when `local` is `undefined` or omits it, so the directive step
always runs for that field.[^effective-ts]

When neither the plugin nor `local` gives `overrides` a value, the file's own
map is left whole, whatever its entries. A `local.overrides` that only sets
`preserve` counts as giving no value. Family-generated overrides count as
managed. With nothing managed, a `union`, `merge` or `difference` in
`local.overrides` acts on the file's own map for the same reason: the
directive names what to change, and dropping the rest could lose a security
pin. A plain value still replaces the map.

When the plugin manages `overrides`, its map replaces the file's, and
`applyLocalDirective` (`package/src/cli/local-merge.ts`) applies the preserve
step after any value/strategy step:[^local-merge-ts] it copies back any entry
from `parsed` whose
value string starts with `<proto>:` for `proto` in the preserve list,
defaulting to `DEFAULT_PRESERVE = ["file", "link", "workspace", "portal"]`
when the directive sets no explicit `preserve`. An explicit `preserve` list on
`local.overrides` replaces the default rather than adding to it.

## Alternatives rejected

- **Require authors to opt in via `local.overrides: { preserve: [...] }}`
  for every project.** Rejected because the failure mode — silent deletion
  of a working local link override — is severe and easy to miss until a
  consumer's local dependency link breaks; the cost of preserving by
  default (copying back a handful of protocol-prefixed entries) is low and
  the desired behavior in the overwhelming majority of repos.
- **Preserve every override protocol, not just `file:`/`link:`/`workspace:`/`portal:`.**
  Rejected for the default list: other protocols such as `git*` are opt-in
  via an explicit `preserve` list on `local.overrides`, since preserving
  arbitrary override protocols by
  default is a broader behavior change than fixing the specific data-loss
  case this decision addresses.

- **Run the preserve step with no managed `overrides` too.** It would write
  only the protocol entries and drop the repository's other overrides, which
  nothing in the plugin asked to manage.

## Consequences

- A plugin that manages no overrides, in a config with no `local.overrides`
  value, leaves the file's override entries alone.
- A bare `export` with no `local` configuration keeps existing
  `file:`/`link:`/`workspace:`/`portal:` override entries instead of
  deleting them.
- `preserve` is overrides-only; array-typed managed fields such as
  `publicHoistPattern` use `strategy`/`excludeByRepo` instead, since a
  "preserve" concept keyed on a value-string
  prefix does not generalize to arrays the same way.
- Any future managed field that can hold local, protocol-prefixed
  developer overrides should be evaluated against this same
  default-preserve precedent before deciding whether it needs opt-in or
  opt-out protection.

[^effective-ts]: effective-ts
[^local-merge-ts]: local-merge-ts
