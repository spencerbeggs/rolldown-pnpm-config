---
"rolldown-pnpm-config": minor
---

## Features

### Managed settings beat pnpm's own defaults

pnpm hands the hook its defaults as if the repository had set them, and a managed value used to lose to them. A managed value now applies unless the consumer sets that key in `pnpm-workspace.yaml`, the global `config.yaml` or a `pnpm_config_*` variable. A managed `dedupePeers: true` now takes effect, so installs can change.

A managed list also replaces pnpm's default list instead of adding to it. `hoistPattern: ["*eslint*"]` no longer keeps `*`, and `gitShallowHosts: ["git.acme.com"]` drops `github.com` and the other default hosts. Include the defaults you want to keep.

`networkConcurrency`, `workspaceConcurrency` and `virtualStoreDirMaxLength` still apply only through `export`.

### Family overrides are scoped to regular dependencies

Family overrides are generated as `<owner>><member>:prod`. An owner's declared peer range is no longer rewritten, and members an owner lists under `optionalDependencies` or `devDependencies` are no longer pinned. A consumer's own override for the same owner and member still wins over the generated one, with or without `:prod`.

### Deprecated settings are converted or reported

* `auditLevel`, `auditConfig`, `updateConfig` and `sideEffectsCacheReadonly` are converted to the settings that replace them, with a warning.
* A consumer's update ignore list now adds to the managed one instead of replacing it.
* Setting the same thing in both spellings is an error.
* Settings that merge into one, such as `auditLevel` with `auditConfig`, fail the build when their `enforcement` or `excludeByRepo` differs.
* Builds and `export` warn about every deprecated setting and say what to use instead. `peerDependencyRules` still works on pnpm 12 and is not converted.

### `export` writes the spelling your pnpm reads

`export` reads `devEngines.packageManager`, then `packageManager`, and writes the spelling that pnpm reads. The nested `overrides: { rules, unused }` and `catalog: { entries, unused }` forms are written only when the lowest pnpm allowed is 12.24 or later, or when the file already uses them. It edits the file in place and keeps comments and key order.

## Bug Fixes

* `export` no longer drops overrides from the workspace file that nothing manages.
* `patchedDependencies` sections and per-patch objects in the plugin config are refused, in `local` too. A workspace file that holds them keeps them.

## Documentation

* pnpm 11 is not supported. The documentation that still named it is corrected, and the managed audit and update settings now use names pnpm 11 does not read.
