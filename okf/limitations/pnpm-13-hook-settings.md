---
type: Limitation
title: Some managed settings have no effect from a hook on pnpm 13
description: "On pnpm 13 the emitted pnpmfile cannot set the unused-override policy or catalog pruning, and the deprecated settings it still delivers are ignored; export covers the first two."
status: draft
tags:
  - compat
generated:
  by: okfit/claude-code
  at: 2026-12-19T03:30:00Z
sources:
  - id: deprecations
    resource: ../../package/src/plugin/deprecations.ts
  - id: modernize-file
    resource: ../../package/src/cli/modernize-file.ts
  - id: settings-catalog
    resource: "npm:@effected/pnpm/settings"
x-okfit-integrity:
  generated:
    body: c11052295ca42146
---

# Some managed settings have no effect from a hook on pnpm 13

## Condition

A consumer installs the emitted pnpmfile under pnpm 13, and the plugin config
sets one of these:

- `overrides.unused`, or its deprecated form `warnUnusedOverrides`. pnpm 13
  keeps the policy inside `overrides: { rules, unused }`. The hook must return
  `overrides` flat, because the next plugin's hook receives what this one
  returns and merges it as a flat map.
- `catalog.unused`, or its deprecated forms `catalogPrune` and
  `cleanupUnusedCatalogs`. pnpm 13 prunes by the policies in the workspace file.
  On pnpm 12 and 13 alike, a catalog a hook returns as `{ entries, unused }`
  fails the command.[^settings-catalog]
- `peerDependencyRules` (with `allowedVersionsFromCatalogs`),
  `ignoredOptionalDependencies`, `dedupePeers` or `dedupePeerDependents`.
  pnpm 13 does not read them.[^settings-catalog]

## Symptom

The setting does nothing at install. The build warns about the deprecated settings,[^deprecations] but not about the
nested `overrides.unused` and `catalog.unused`, which pnpm 12 does not deprecate.

## Why it is acceptable

On pnpm 12 the hook can set every one of these. On either major pnpm never
warns about an unused selector that a hook added, so the unused-override policy
only concerns the selectors in the workspace file.[^settings-catalog] A repository that runs `export` gets
the unused-override policy and the prune policy in `pnpm-workspace.yaml`, in the
form pnpm 13 reads.[^modernize-file] `overrides` entries with `:peer` and
`:optional` replace `peerDependencyRules` and `ignoredOptionalDependencies` on
both majors. The plugin does not convert `peerDependencyRules`, because a
`:peer` override behaves differently.

## Fix

The two policies need pnpm to accept them from a hook in a form that other
hooks can still merge. Nothing in this repository can supply that.

This bounds the promise in
[managed pnpm fields](../interfaces/managed-pnpm-fields.md) and the
[`{ base, manifest, name }` contract](../interfaces/base-manifest-name.md). See
[the kit's settings catalog decides what the plugin supports](../decisions/kit-catalog-decides-support.md).

[^deprecations]: deprecations
[^modernize-file]: modernize-file
[^settings-catalog]: settings-catalog
