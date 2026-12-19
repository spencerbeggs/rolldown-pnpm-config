import { Predicate, Schema } from "effect";
import { FIELD_SCHEMAS } from "../registry.js";

const isSettingValue = Schema.is(FIELD_SCHEMAS.patchedDependencies);

/**
 * Whether `value` is a policy word for `unused` (`"warn"`), asked of the kit's
 * `patchedDependencies` schema: the section arm is the only one that takes a
 * `rules` mapping beside an `unused` of this value. The probe rule is one the
 * schema accepts.
 */
const isUnusedPolicy = (value: unknown): boolean => isSettingValue({ rules: { probe: "probe.patch" }, unused: value });

/** What this plugin tells an author whose `patchedDependencies` holds a shape it cannot merge. @internal */
export const PATCH_SHAPE_MESSAGE =
	"`patchedDependencies` must map each package to a patch path; sections and per-patch options are not supported";

type PatchMap = Record<string, unknown>;

const isMap = (value: unknown): value is PatchMap => Predicate.isObject(value) && !Array.isArray(value);

/**
 * True for pnpm 12's `{ rules, unused }` section, told from a plain map by its
 * value types: `rules` holds a mapping, or is absent (a bare `rules:` is null,
 * which counts as absent) while `unused` holds one of pnpm's policy words. A
 * map naming a package `rules` or `unused` with a path value is a map.
 *
 * @internal
 */
export function isPatchSection(value: unknown): value is PatchMap {
	if (!isMap(value)) return false;
	if (value.rules !== undefined && value.rules !== null) return isMap(value.rules);
	return isUnusedPolicy(value.unused);
}

/**
 * The message for a file whose section keys sit beside package entries
 * (`{ unused: ignore, "a@1.0.0": a.patch }`), a file pnpm refuses, or
 * `undefined` for any other value. Merging into it would put the plugin's
 * patches under a new `rules` beside the entries.
 *
 * @internal
 */
export function mixedSectionError(value: unknown): string | undefined {
	if (!isPatchSection(value)) return undefined;
	const entries = Object.keys(value).filter((key) => key !== "rules" && key !== "unused");
	if (entries.length === 0) return undefined;
	return `\`patchedDependencies\` in the workspace file holds ${entries.map((key) => `"${key}"`).join(", ")} beside \`rules\` or \`unused\`, which pnpm refuses: move the entries under \`rules\`, or remove the section keys`;
}

/**
 * The message for a value this plugin cannot merge (a section, or a patch
 * given as an object), or `undefined` for a plain map of paths. Any other
 * wrong shape is the schema's to refuse.
 *
 * @internal
 */
export function patchShapeError(value: unknown): string | undefined {
	if (isPatchSection(value)) return PATCH_SHAPE_MESSAGE;
	if (isMap(value) && Object.values(value).some(isMap)) return PATCH_SHAPE_MESSAGE;
	return undefined;
}

/** The patch entries a file holds: a section's `rules`, or the map itself. */
function entriesOf(value: unknown): PatchMap {
	if (isPatchSection(value)) return isMap(value.rules) ? value.rules : {};
	return isMap(value) ? value : {};
}

/**
 * Every patch a workspace file holds as a package-to-path map, whatever form
 * it takes (a flat map or a section, a path or a `{ path, ... }` object). An
 * entry that is neither stays as it is.
 *
 * @internal
 */
export function flattenPatches(value: unknown): PatchMap {
	return Object.fromEntries(
		Object.entries(entriesOf(value)).map(([key, entry]) => [
			key,
			isMap(entry) && typeof entry.path === "string" ? entry.path : entry,
		]),
	);
}

const sameEntries = (a: PatchMap, b: PatchMap): boolean => {
	const keys = Object.keys(a);
	return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
};

/**
 * Write `flat`, the package-to-path map after the merge, back into the form
 * `original` has. A file entry the merge did not change is kept as it is; one
 * whose path changed keeps its other keys (`unused`, `fixes`) under the new
 * path. A section keeps its other keys and gains `rules` when it had none; a
 * flat map stays flat, because pnpm 13 reads no section from a workspace file.
 * When the merge changed nothing, `original` itself comes back.
 *
 * @internal
 */
export function foldPatches(original: unknown, flat: PatchMap): unknown {
	if (original === undefined) return flat;
	if (sameEntries(flattenPatches(original), flat)) return original;
	const held = entriesOf(original);
	const rules = Object.fromEntries(
		Object.entries(flat).map(([key, path]) => {
			const entry = held[key];
			if (!isMap(entry) || typeof path !== "string") return [key, path];
			return [key, entry.path === path ? entry : { ...entry, path }];
		}),
	);
	return isPatchSection(original) ? { ...original, rules } : rules;
}
