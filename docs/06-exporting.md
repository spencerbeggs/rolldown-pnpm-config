# Exporting to pnpm-workspace.yaml

`rolldown-pnpm-config export` materializes the managed plugin config directly into the consuming repo's `pnpm-workspace.yaml`. It is the path for repos that develop or dogfood the plugin itself and cannot consume it as a config dependency.

## The command

```bash
npx rolldown-pnpm-config export [path]
# Exported to /path/to/pnpm-workspace.yaml
```

With no `path` argument the command finds the nearest `pnpm-workspace.yaml` walking up from the current directory. The optional path argument points at a specific file.

The command edits the file in place. Comments, key order, quoting and unchanged lines stay as they are. When a single value moves to another key, such as `auditLevel` to `audit.level`, the comment on that line is lost. A list item the plugin removes takes its own comment with it. Fields and catalogs the plugin does not manage are left untouched. A file that does not exist yet is written with sorted keys.

`export` prints a warning for each [deprecated setting](./04-pnpm-settings-coverage.md#deprecated-settings) in the plugin config, under `--dry-run` too. `preview` prints the same warnings, after the explorer closes when it opens one.

## Which spelling export writes

pnpm versions read some settings in different spellings. `export` finds your pnpm in the `package.json` beside the workspace file: `devEngines.packageManager` first, then `packageManager`. For a range it uses the lowest version the range allows. A `devEngines` version without a lowest one, such as `latest` or `<14`, is skipped. With neither field it writes for an early pnpm 12.

For the settings that the plugin or `local` manages, it writes the current spelling:

| Setting | pnpm 12.0 to 12.23, or no pin | pnpm 12.24 and later | pnpm 13 |
| ------- | ------- | ------- | ------- |
| audit level and ignored advisories | `audit` | `audit` | `audit` |
| update ignore list | `update` | `update` | `update` |
| read-only side effects cache | `sideEffectsCache` | `sideEffectsCache` | `sideEffectsCache` |
| unused override policy | `overrides` and `warnUnusedOverrides` | `overrides: { rules, unused }` | `overrides: { rules, unused }` |
| catalog prune policy | `catalogPrune` beside the catalogs | `catalog: { entries, unused }` | `catalogs.<name>: { entries, unused }` in every catalog |

pnpm before 12.24 fails on a file with the nested `{ rules, unused }` or `{ entries, unused }` forms. `export` writes them only when the lowest pnpm you allow is 12.24 or later. A setting the file already nests stays nested whatever the pin.

For example, this config prunes unused catalog entries:

```ts
catalog: { entries: { zod: "^4.0.0" }, unused: "prune" },
```

With `"packageManager": "pnpm@12.24.0"` or a later pnpm 12, `export` writes:

```yaml
catalog:
  entries:
    zod: ^4.0.0
  unused: prune
```

With an earlier pnpm 12, or no pin, it keeps the flat settings:

```yaml
catalogPrune: true
catalogs:
  default:
    zod: ^4.0.0
```

On pnpm 13 it writes the policy into each catalog:

```yaml
catalogs:
  default:
    entries:
      zod: ^4.0.0
    unused: prune
```

Deprecated spellings already in the file are converted first, so `updateConfig.ignoreDependencies` in the file joins a managed `update.ignoreDeps`. A few rules apply:

- A deprecated setting keeps its spelling when neither the plugin nor `local` manages that setting.
- A setting that converts only in part, such as an `auditConfig` that holds `ignoreCves`, stays whole in the file. The part pnpm reads is also written under `audit`.
- An `updateConfig` beside `update` is removed when the plugin or `local` manages `update`, because pnpm ignores it.
- When the plugin stops setting a prune policy, an `unused` that an earlier export wrote stays in the file. Remove it by hand.

## Previewing changes before writing

Pass `--dry-run` to print the canonical diff to stdout without writing the file:

```bash
npx rolldown-pnpm-config export --dry-run
# /path/to/pnpm-workspace.yaml (dry run — not written)
#
# + added  ~ changed  - removed   (local) local override  (unmanaged) not managed
```

For a person in a colour terminal the diff is coloured and a swatch legend (added, removed, modified, unchanged, unmanaged) is printed above it. Piped, in CI or for an agent (`--agent`) it is plain text, and the gutters and the `(local)`/`(unmanaged)` tags carry the same meaning. By default the diff collapses unchanged context lines. Pass `--full` alongside `--dry-run` to emit the entire canonical tree:

```bash
npx rolldown-pnpm-config export --dry-run --full
# example output (varies by environment)
```

## The preview command

`rolldown-pnpm-config preview` opens an interactive tabbed explorer without writing anything:

```bash
npx rolldown-pnpm-config preview [path]
# interactive tabbed explorer (Changes / Full / Simulated) in a terminal
# piped, CI or --agent: prints the Changes diff and exits
```

The explorer has three tabs:

- **Changes** — the diff between the current file and what export would write, with context collapsing.
- **Full** — the same diff with every line shown.
- **Simulated** — the calculated config a fresh consuming repo would get, with no local overrides applied. It renders as a plain `pnpm-workspace.yaml` listing rather than a diff. Each top-level field is annotated with how the plugin combines it (`merge` or `overwrite`) and how it is enforced (`· warn` or `· error`; unenforced fields carry no suffix).

A colour legend sits below the tab bar and tracks the active tab: Changes and Full show the diff legend (added, removed, modified, unchanged, unmanaged), Simulated shows its own (merge, overwrite, warn, error). `Tab`/`Shift-Tab` switch tabs, `↑`/`↓`, `PgUp`/`PgDn` and `Home`/`End` scroll a view longer than the terminal, and `q`, `⏎` or `Esc` closes the explorer. When the run cannot prompt (CI, piped output, an agent) the `preview` command falls back to printing the Changes diff and exiting — it never hangs.

## What export preserves

The export does not delete catalogs or fields it does not manage. A managed catalog, default or named, is merged per package with the file's catalog of the same name, as an install merges them: the managed value wins on a package both hold, and a package only the file holds is kept, so a package the plugin stops serving stays in the file until you remove it. `local: { catalogs: { strategy: "rewrite" } }` makes each managed named catalog replace the file's instead. When neither the plugin nor `local` sets any overrides, the file's `overrides` stay whole. When the plugin manages `overrides`, its map replaces the file's, except that entries whose value starts with `file:`, `link:`, `workspace:` or `portal:` are copied back from the existing file on every run. This preserves local path references and workspace links that the consuming repo added and the managed config has no opinion on. The default preserve list is `["file", "link", "workspace", "portal"]`. It applies even when no `local.overrides` directive is set. A preserved entry, or one from `local.overrides`, replaces a [family's generated override](./03-concepts.md#locked-families-and-owner-scoped-overrides) for the same owner and member, even when only one of the two keys ends in `:prod`.

## The `local` field

The optional `local` field on `PluginConfig` lets you adjust what the export writes for this repo without affecting the built pnpmfile or any other consumer. It is export-time only — `freeze`, the virtual pnpmfile module and the bundled runtime are all unaffected.

Each entry in `local` is either a bare value (which overwrites the managed value) or a directive object `{ preserve?, value?, strategy? }`:

| Form | Effect |
| ---- | ------ |
| bare value | Overwrites the managed value entirely. |
| `{ value }` | Overwrites the managed value entirely. |
| `{ strategy: "union", value }` | Record merge (value wins on key clash) or array set-union. Array elements are deduped by value, so two objects with the same keys count once. |
| `{ strategy: "difference", value }` | Remove keys in `value` (a map) from the managed record, or remove elements from the managed array (an object element matches by value, whatever its key order). |
| `{ strategy: "rewrite" }` | No value: writes the managed value alone and drops the entries the file would otherwise keep. On `catalogs`, each managed named catalog replaces the file's by name. |
| `{ preserve: [...protocols] }` | For `overrides` only: copy back entries from the existing file whose value starts with a listed protocol prefix. Overrides the default `["file","link","workspace","portal"]` list. |

A deprecated key in `local`, such as `local.auditLevel`, acts on the managed `audit.level`. Setting the same key in both spellings is an error, and so is a directive on either one when both are set: write it all under `audit`. `local.patchedDependencies` takes only a map of packages to patch paths, as the plugin config does.

When the plugin manages no `overrides`, a `union`, `merge` or `difference` on `local.overrides` acts on the file's own map: `union` and `merge` add to it, `difference` removes from it, and every other entry stays. A bare value or `{ value }` still replaces the file's map, except for its `file:`, `link:`, `workspace:` and `portal:` entries.

A catalog in `local.catalogs` is either a plain map or a declaration like the ones in the plugin's own `catalogs`. These two write the same catalog:

```ts
local: {
  catalogs: { strategy: "union", value: { "acme:local": { esbuild: "^0.28.2" } } },
},
```

```ts
local: {
  catalogs: { strategy: "union", value: { "acme:local": { packages: { esbuild: "^0.28.2" } } } },
},
```

A declaration also writes its `:peers` and `:exact` catalogs. It takes no `families`: the build generates their overrides, and the build ignores `local`. A mistyped or outdated key fails the export, as it fails the build in the plugin's own `catalogs`. `upgrade` reads only the plugin's own `catalogs`, so it never moves a version in `local.catalogs`. Update those by hand.

A full example:

```ts
export const plugin = {
  name: "@acme/pnpm-config",
  overrides: { "tar@<6.2.1": ">=6.2.1" },
  publicHoistPattern: ["@types/*", "@acme/cli"],
  local: {
    // add local patterns on top of the managed list
    publicHoistPattern: { strategy: "union", value: ["@acme/dev-tools"] },
    // remove one managed override entry that this repo does not need
    overrides: { strategy: "difference", value: { "tar@<6.2.1": ">=6.2.1" } },
    // overwrite a field entirely for this repo
    strictDepBuilds: false,
  },
} satisfies PluginConfig;
```

## excludeByRepo

`publicHoistPattern` accepts an `excludeByRepo` map keyed by consuming-repo name (the `name` field from the root `package.json` of the repo where the config runs). On each export the plugin reads the consuming repo's `package.json` name and drops the listed patterns from `publicHoistPattern` before writing.

```ts
publicHoistPattern: {
  value: ["@types/*", "@acme/cli", "@acme/mcp"],
  excludeByRepo: {
    // in consumer-a, drop the two @acme/* entries from the hoist list
    "consumer-a": ["@acme/cli", "@acme/mcp"],
  },
}
```

`excludeByRepo` is applied before any `local` directive for the field, so the effective value a `local.publicHoistPattern` union or difference merges against is already the repo-filtered list.

## Related pages

- [Getting started](./01-getting-started.md) — author the config and run the plugin build.
- [Concepts](./03-concepts.md) — the enforcement model and catalog semantics.
- [Upgrading catalogs](./05-upgrading-catalogs.md) — the `upgrade` CLI.
- [Distributing dependency patches](./07-distributing-patches.md) — how `export` writes patch entries with local on-disk paths.
