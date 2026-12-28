import type { CatalogDeclaration } from "../catalogs.js";
import { normalizeCatalogs } from "../catalogs.js";
import { isMapping } from "../is-mapping.js";
import { removedEntryKey, unknownCatalogKey } from "../plugin/freeze.js";
import { desugarSecondForms } from "../plugin/second-forms.js";
import { WORKSPACE_FIELDS } from "../registry.js";
import { excludeByRepo } from "../runtime/ctx.js";
import type { Manifest } from "../runtime/types.js";
import { MAP_EXPORT_FIELDS, UNION_EXPORT_FIELDS, applyLocalDirective, isLocalDirective } from "./local-merge.js";
import { modernizeLocal } from "./modernize-local.js";

/** Apply the manifest's excludeByRepo refine to publicHoistPattern, if present. */
function applyExcludeByRepo(out: Record<string, unknown>, manifest: Manifest, rootName: string | undefined): void {
	const byRepo = manifest.publicHoistPattern?.options?.excludeByRepo as Record<string, string[]> | undefined;
	const phl = out.publicHoistPattern;
	if (byRepo && typeof byRepo === "object" && Array.isArray(phl)) {
		out.publicHoistPattern = excludeByRepo(phl as string[], { rootName }, byRepo);
	}
}

type Directive = Record<string, unknown> & {
	value?: unknown;
	strategy?: "union" | "difference" | "merge" | "rewrite";
};

/** `local` with its second forms desugared, and its `catalog` held apart as a directive. */
interface FlatLocal {
	readonly fields: Record<string, unknown>;
	/** `local.catalog` as a directive on the default catalog (a bare value is `{ value }`). */
	readonly defaultCatalog: Directive | undefined;
}

/** True when a `local.catalogs` value (a map of catalogs or an array of names) names `default`. */
function namesDefault(value: unknown): boolean {
	return Array.isArray(value) ? value.map(String).includes("default") : isMapping(value) && value.default !== undefined;
}

/**
 * `local.catalogs` as plain package maps: a declaration (an entry whose
 * `packages` is a map) becomes the catalogs the build would serve for it,
 * `:peers` and `:exact` included, and a plain map is kept. A list of names
 * (a `difference`) passes through.
 *
 * @throws `Error` when a declaration sets `families`, whose overrides only the
 * build generates, when it holds a key a served catalog refuses, or when an
 * `exact` value cannot be derived.
 */
function flattenLocalCatalogs(catalogs: unknown): unknown {
	if (!isMapping(catalogs)) return catalogs;
	const out: Record<string, unknown> = {};
	for (const [name, catalog] of Object.entries(catalogs)) {
		if (!isMapping(catalog) || !isMapping(catalog.packages)) {
			out[name] = catalog;
			continue;
		}
		if (catalog.families !== undefined) {
			throw new Error(`local: catalogs.${name} takes no families; declare them under the config's own catalogs.`);
		}
		const declaration = { [name]: catalog as unknown as CatalogDeclaration };
		const refused = removedEntryKey(declaration) ?? unknownCatalogKey(declaration);
		if (refused !== undefined) throw new Error(`local: ${refused}`);
		Object.assign(out, normalizeCatalogs(declaration));
	}
	return out;
}

/**
 * The file's catalogs with only the package entries of one whose `packages`
 * holds a map. Exports up to 4.3.7 wrote a `local.catalogs` declaration through
 * whole (`packages`, `exact`, `families`), which pnpm refuses to load; a
 * package's value is a string, or a number for an unquoted `5`, so no package
 * is dropped.
 */
function withoutWrittenDeclarations(catalogs: unknown): Record<string, unknown> {
	if (!isMapping(catalogs)) return {};
	return Object.fromEntries(
		Object.entries(catalogs).map(([name, catalog]) => {
			if (!isMapping(catalog) || !isMapping(catalog.packages)) return [name, catalog];
			const isRange = (value: unknown) => typeof value === "string" || typeof value === "number";
			return [name, Object.fromEntries(Object.entries(catalog).filter(([, value]) => isRange(value)))];
		}),
	);
}

/**
 * Desugar `local`'s second forms into plain maps, the declarations in
 * `local.catalogs` included (see `flattenLocalCatalogs`). A `{ value, strategy, preserve }` directive on `overrides` or
 * `catalogs` is desugared inside its `value`. `local.catalog` (bare or a
 * directive) is desugared on its own and held apart: it acts on the default
 * catalog only, after `local.catalogs` has been applied, so the two compose.
 * Both naming the default catalog is refused.
 */
function desugarLocal(local: Record<string, unknown>): FlatLocal {
	const directives: Record<string, Directive> = {};
	const { catalog: rawCatalog, ...rest } = local;
	const unwrapped: Record<string, unknown> = { ...rest };
	for (const field of ["overrides", "catalogs"]) {
		if (isLocalDirective(local[field])) {
			const directive = local[field] as Directive;
			directives[field] = directive;
			if ("value" in directive) unwrapped[field] = directive.value;
			else delete unwrapped[field];
		}
	}

	let defaultCatalog: Directive | undefined;
	if (rawCatalog !== undefined && rawCatalog !== null) {
		const directive: Directive = isLocalDirective(rawCatalog)
			? { ...(rawCatalog as Directive) }
			: { value: rawCatalog };
		if (namesDefault(unwrapped.catalogs)) {
			throw new Error("local: catalog and catalogs.default both declare the default catalog; keep one of them.");
		}
		// A difference may list package names; anything else is a catalog value
		// in either form, folded here so its sub-keys set their twins.
		if (directive.value !== undefined && !Array.isArray(directive.value)) {
			unwrapped.catalog = directive.value;
		}
		defaultCatalog = directive;
	}

	const catalogs = flattenLocalCatalogs(unwrapped.catalogs);
	delete unwrapped.catalogs;
	const fields = desugarSecondForms(unwrapped, "local", { catalogShape: "map" });
	if (defaultCatalog !== undefined && "catalog" in unwrapped) {
		// An empty catalog folds to nothing: it declares no packages.
		defaultCatalog.value = isMapping(fields.catalogs) ? fields.catalogs.default : {};
	}
	delete fields.catalogs;
	if (catalogs !== undefined) fields.catalogs = catalogs;
	for (const [field, directive] of Object.entries(directives)) {
		fields[field] = fields[field] === undefined ? directive : { ...directive, value: fields[field] };
	}
	return { fields, defaultCatalog };
}

/**
 * The default catalog's packages after `local.catalog`, with the file's own
 * entries kept under the result. Each strategy gives what it gave when
 * `catalog` was a map field merged with the file:
 * - `union` / `merge`: the local packages laid over the managed ones;
 * - `difference`: the listed packages (an array of names, or a map's keys)
 *   removed from the managed and file entries together;
 * - `rewrite`: the managed catalog alone, the file's own entries dropped;
 * - a bare value: the managed catalog replaced by it.
 * With no directive, or one with no value, the managed catalog passes through.
 * `undefined` means nothing to write.
 */
function defaultCatalogOf(managed: unknown, directive: Directive | undefined, file: unknown): unknown {
	const keepFile = (value: unknown): unknown =>
		isMapping(file) && (value === undefined || isMapping(value)) ? { ...file, ...(value ?? {}) } : value;
	const strategy = directive?.strategy === "merge" ? "union" : directive?.strategy;
	const value = directive?.value;
	if (strategy === "rewrite") return managed;
	if (value === undefined) return keepFile(managed);
	if (strategy === "union")
		return keepFile({ ...(isMapping(managed) ? managed : {}), ...(isMapping(value) ? value : {}) });
	if (strategy === "difference") {
		const base = keepFile(managed);
		if (!isMapping(base)) return undefined;
		const out: Record<string, unknown> = { ...base };
		const names = Array.isArray(value) ? value.map(String) : isMapping(value) ? Object.keys(value) : [];
		for (const name of names) delete out[name];
		return out;
	}
	return keepFile(value);
}

/**
 * Compute the effective workspace fields for THIS repo: managed base, then
 * excludeByRepo on publicHoistPattern, then per-field local directives.
 * `overrides` always runs (default file-protocol preserve), even with no local;
 * with neither side giving it a value, the file's own is left alone.
 * Union- and map-strategy fields also keep the existing file's entries unless `rewrite`.
 * Only `local` keys that are managed workspace settings apply: a plugin-only
 * key (`localPatchesDir`) or any other non-setting never reaches the yaml.
 * pnpm 12's nested `overrides` and `catalog` forms in `local` and in the file
 * are desugared first, so every merge sees flat maps and the default catalog
 * as `catalogs.default`; `respellForFile` writes them back in the file's form.
 * Every managed catalog is laid over the file's own per package (managed wins
 * on a shared key, a file-only package is kept), as install merges them: the
 * default catalog after `local.catalog` acts on it, a named one after
 * `local.catalogs` does. `local.catalogs: { strategy: "rewrite" }` opts the
 * named catalogs back into replace-by-name.
 * A deprecated key in `local` first acts on the successor the managed value is
 * held under (see `modernizeLocal`); the file's own deprecated keys are already
 * converted when it arrives (see `modernizeParsed`).
 *
 * @throws `Error` when `local` sets a nested sub-key beside its twin setting,
 * when `local` sets a deprecated setting and its successor to the same key,
 * when `local` or the file sets `catalog` beside `catalogs.default`, when a
 * `local.catalogs` declaration sets `families` or an unknown key, or when
 * pnpm would refuse a section option.
 *
 * @internal
 */
export function effectiveManaged(
	managedInput: Record<string, unknown>,
	localInput: Record<string, unknown> | undefined,
	parsedInput: Record<string, unknown>,
	manifest: Manifest,
	rootName: string | undefined,
): Record<string, unknown> {
	const { managed: out, local, file: parsed } = modernizeLocal(managedInput, localInput, parsedInput);
	applyExcludeByRepo(out, manifest, rootName);
	const { fields: flatLocal, defaultCatalog } =
		local === undefined ? { fields: undefined, defaultCatalog: undefined } : desugarLocal(local);
	const flatParsed = desugarSecondForms(parsed, "pnpm-workspace.yaml", {
		catalogShape: "map",
		twinConflict: "nestedWins",
	});

	const keepFileFields = [...UNION_EXPORT_FIELDS, ...MAP_EXPORT_FIELDS].filter((f) => f in out || f in flatParsed);
	const localFields = Object.keys(flatLocal ?? {}).filter((f) => WORKSPACE_FIELDS.has(f));
	const fields = new Set<string>(["overrides", ...keepFileFields, ...localFields]);
	const generated = manifest.overrides?.options?.generated;
	for (const field of fields) {
		const next = applyLocalDirective(out[field], flatLocal?.[field], flatParsed[field], field, generated);
		if (next === undefined) delete out[field];
		else out[field] = next;
	}

	// The default catalog: `local.catalog`, then the file's own entries kept under it.
	const catalogs = isMapping(out.catalogs) ? out.catalogs : {};
	const fileCatalogs = withoutWrittenDeclarations(flatParsed.catalogs);
	if (catalogs.default !== undefined || defaultCatalog !== undefined) {
		const next = defaultCatalogOf(catalogs.default, defaultCatalog, fileCatalogs.default);
		if (next !== undefined) {
			out.catalogs = { ...catalogs, default: next }; // `default` keeps its position
		} else {
			const { default: _, ...named } = catalogs;
			if (Object.keys(named).length > 0) out.catalogs = named;
			else delete out.catalogs;
		}
	}

	// Named catalogs: the file's own packages kept under each managed catalog.
	const rewriteNamed =
		isLocalDirective(flatLocal?.catalogs) && (flatLocal?.catalogs as Directive | undefined)?.strategy === "rewrite";
	if (!rewriteNamed && isMapping(out.catalogs)) {
		const next: Record<string, unknown> = {};
		for (const [name, catalog] of Object.entries(out.catalogs)) {
			const fileCatalog = fileCatalogs[name];
			next[name] =
				name !== "default" && isMapping(catalog) && isMapping(fileCatalog) ? { ...fileCatalog, ...catalog } : catalog;
		}
		out.catalogs = next;
	}
	return out;
}

/**
 * The fresh-consumer ("vanilla") workspace fields: managed base + excludeByRepo
 * only — no local overlay and no preserve.
 *
 * @internal
 */
export function vanillaManaged(
	managed: Record<string, unknown>,
	manifest: Manifest,
	rootName: string | undefined,
): Record<string, unknown> {
	const out: Record<string, unknown> = { ...managed };
	applyExcludeByRepo(out, manifest, rootName);
	return out;
}
