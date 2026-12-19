---
type: Decision
title: A managed value beats a default pnpm filled in
description: pnpm hands the hook its own defaults as if they were set, so the runtime treats a fixed default that the consumer declares nowhere as unset, and the managed value applies.
status: stable
tags:
  - architecture
  - compat
generated:
  by: okfit/claude-code
  at: 2026-12-19T04:07:09Z
sources:
  - id: runtime-index
    resource: ../../package/src/runtime/index.ts
  - id: declared
    resource: ../../package/src/runtime/declared.ts
  - id: registry
    resource: ../../package/src/registry.ts
  - id: freeze
    resource: ../../package/src/plugin/freeze.ts
  - id: install-test
    resource: ../../package/__test__/integration/prefilled-defaults.int.test.ts
  - id: owner
    resource: conversation with the repository owner
    author: human:spencer
    last_modified: 2026-12-18T00:00:00Z
x-okfit-integrity:
  generated:
    body: d241dd079415c417
  verified:
    by: human:spencer
    at: 2026-12-19T19:56:23Z
    content: ab923a21fefcd61d
verified:
  - by: human:spencer
    at: 2026-12-19T19:55:22Z
  - by: human:spencer
    at: 2026-12-19T19:56:23Z
---

# A managed value beats a default pnpm filled in

## Context

pnpm passes `updateConfig` its resolved configuration. Most settings arrive
with a value even when nobody set them, and nothing marks that value as a
default. The consumer's value wins in most strategies (`local ?? managed`), so
pnpm's own default beat the managed value, and a managed setting such as
`autoInstallPeers: false` had no effect without a message.

## Decision

The runtime treats an incoming value as unset when both hold:[^runtime-index]

- it equals a fixed default pnpm fills in on pnpm 12 or 13;
- the consumer declares the setting in neither `pnpm-workspace.yaml`, pnpm's
  global `config.yaml` nor a `pnpm_config_*` variable. The last two count only
  for a setting pnpm reads there.

The managed value then applies, an empty managed list included. The owner chose
this over leaving the defaults in place.[^owner] A consumer who writes pnpm's
default out keeps it.[^install-test]

Any spelling declares a setting: its own name, a sub-key such as
`catalog.mode`, its successor, and each deprecated name. `freeze` works these
out from the settings catalog and puts them in the manifest beside the
defaults, so the runtime holds no pnpm facts.[^freeze]

Where the runtime cannot tell, the consumer's side wins:

- **An unscannable workspace file keeps every incoming value.** The runtime has
  no YAML parser, so it scans lines. A flow-style root, a root `<<`, an
  `include` or several documents is a file it cannot be sure about. A global
  file it cannot scan counts as declaring every key.[^declared]
- **A computed default is never replaced.** pnpm works out
  `networkConcurrency`, `workspaceConcurrency` and `virtualStoreDirMaxLength`,
  so no fixed value tells a default from a command-line flag.[^registry]

## Alternatives rejected

- **Leave pnpm's default in place.** Most managed scalars would do nothing at
  install, silently.
- **Always prefer the managed value.** A consumer could no longer override a
  setting, which is the base rule of every strategy that is not enforced.
- **Bundle a YAML parser.** The pnpmfile ships with no dependencies, and the
  scanner only has to list keys. It fails toward keeping the consumer's value.
- **Compare with the default alone.** A consumer who writes the default out on
  purpose would lose it.

## Consequences

- A command-line flag set to any other value wins. A flag that repeats pnpm's
  fixed default loses to the managed value, because a hook cannot see flags.
- Managed `networkConcurrency`, `workspaceConcurrency` and
  `virtualStoreDirMaxLength` apply only through `export`.
- A default pnpm changes in a later release counts as the consumer's value
  until the settings catalog records it.
- A managed list replaces pnpm's default list rather than joining it:
  `hoistPattern: ["*eslint*"]` drops `*`, and a `gitShallowHosts` list drops
  `github.com` and the rest. Authors include the defaults they want.
- When two plugins manage one setting and the first sets pnpm's default, the
  later plugin takes that value for a default, so its own value wins.
- A value taken for a default reports no divergence, so it never triggers a
  warning or an `error` enforcement.

[^runtime-index]: `package/src/runtime/index.ts`
[^declared]: `package/src/runtime/declared.ts`
[^registry]: `package/src/registry.ts`
[^freeze]: `package/src/plugin/freeze.ts`
[^install-test]: `package/__test__/integration/prefilled-defaults.int.test.ts`
[^owner]: conversation with the repository owner
