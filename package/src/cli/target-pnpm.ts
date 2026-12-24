import type { PnpmMajor } from "@effected/pnpm/settings";
import { PnpmSettingsCatalog } from "@effected/pnpm/settings";
import { SemVer } from "@effected/semver";
import { Option, Predicate, Result } from "effect";
import { parseRange } from "../semver-util.js";

/** The pnpm a repository pins, as far as `export` writes files differently for it. @internal */
export interface TargetPnpm {
	/** The major whose spellings are written: 13 when the lowest pnpm allowed is 13 or later, else 12. */
	readonly major: PnpmMajor;
	/** Whether every pnpm allowed reads the nested `overrides` and `catalog` forms in a workspace file. */
	readonly nestedForms: boolean;
}

/**
 * The first pnpm that reads both `overrides: { rules, unused }` and `catalog: {
 * entries, unused }` in `pnpm-workspace.yaml`, from the kit's catalog
 * (`objectFormSince`); an earlier one refuses the file with
 * `ERR_PNPM_INVALID_SETTING`. No pnpm 12 reads a nested named catalog.
 * `undefined` when the kit establishes no first version for one of them, and
 * then the two settings stay flat.
 */
const NESTED_FORMS_SINCE: SemVer | undefined = Option.getOrUndefined(
	Option.flatMap(
		Option.all(
			[PnpmSettingsCatalog.entries.overrides, PnpmSettingsCatalog.entries.catalog].map((entry) =>
				Option.flatMap(entry.objectFormSince, (version) => Result.getSuccess(SemVer.parseResult(version))),
			),
		),
		SemVer.max,
	),
);

/** The lowest version `range` allows, or `undefined` when it sets no minimum or is not a range. */
function minimumOf(range: string): SemVer | undefined {
	// pnpm accepts a leading `v`; the range parser does not.
	const parsed = parseRange(range.replace(/(^|[\s<>=~^|])v(?=\d)/g, "$1"));
	const minimums = (parsed?.sets ?? []).map((set) =>
		Option.getOrUndefined(
			SemVer.max(set.filter(({ operator }) => operator !== "<" && operator !== "<=").map(({ version }) => version)),
		),
	);
	const bounded = minimums.flatMap((version) => (version?.gt(SemVer.of(0, 0, 0)) ? [version] : []));
	// One alternative without a minimum leaves the whole range without one.
	return bounded.length < minimums.length ? undefined : Option.getOrUndefined(SemVer.min(bounded));
}

/** The lowest pnpm a root manifest allows: `devEngines.packageManager` first, then `packageManager`. */
function lowestPnpm(rootManifest: unknown): SemVer | undefined {
	if (!Predicate.isObject(rootManifest)) return undefined;
	const { devEngines, packageManager } = rootManifest as Record<string, unknown>;
	const declared = Predicate.isObject(devEngines) ? (devEngines as Record<string, unknown>).packageManager : undefined;
	for (const entry of Array.isArray(declared) ? declared : [declared]) {
		if (!Predicate.isObject(entry)) continue;
		const { name, version } = entry as Record<string, unknown>;
		const minimum = name === "pnpm" && typeof version === "string" ? minimumOf(version) : undefined;
		if (minimum !== undefined) return minimum;
	}
	return typeof packageManager === "string" && packageManager.startsWith("pnpm@")
		? minimumOf(packageManager.slice("pnpm@".length))
		: undefined;
}

/**
 * The pnpm `export` writes for, from the repository's root `package.json` by
 * the lowest version it allows. Without a minimum it is a pnpm 12 that may not
 * read the nested forms.
 *
 * @internal
 */
export function targetPnpm(rootManifest: unknown): TargetPnpm {
	const lowest = lowestPnpm(rootManifest);
	return {
		major: lowest !== undefined && lowest.major >= 13 ? 13 : 12,
		nestedForms: NESTED_FORMS_SINCE !== undefined && (lowest?.gte(NESTED_FORMS_SINCE) ?? false),
	};
}
