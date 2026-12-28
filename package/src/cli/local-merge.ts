import { Array as Arr, Predicate } from "effect";
import { isMapping } from "../is-mapping.js";
import { isLocalDirective } from "../local-directive.js";
import { FIELD_REGISTRY } from "../registry.js";
import { yieldGenerated } from "../runtime/override-keys.js";
import { sectionMerge, unionRecord } from "../runtime/strategies/arrays.js";
import { mapChildWins } from "../runtime/strategies/maps.js";
import type { Strategy } from "../runtime/types.js";

export { isLocalDirective };

/** Default protocols whose existing-file override entries are preserved. @internal */
export const DEFAULT_PRESERVE: readonly string[] = ["file", "link", "workspace", "portal"];

/**
 * Fields whose runtime strategy unions the file with the managed value, derived
 * from `FIELD_REGISTRY` so `export` keeps hand-added entries as install does.
 * `local: { strategy: "rewrite" }` opts a field back into overwrite.
 *
 * @internal
 */
export const UNION_EXPORT_FIELDS: ReadonlySet<string> = new Set(
	Object.entries(FIELD_REGISTRY)
		.filter(([, p]) => p.strategy === "arrayUnion" || p.strategy === "arrayRecordUnion")
		.map(([name]) => name),
);

/** The runtime map strategies `export` replays, the file as base and the managed value on top. */
const MAP_STRATEGIES: Readonly<Record<string, Strategy>> = { mapChildWins, sectionMerge };

/**
 * Map fields' runtime strategy functions, keyed by field: every
 * `FIELD_REGISTRY` entry whose strategy is `mapChildWins` or `sectionMerge`.
 * `export` merges through the same function with the arguments the other way
 * round: the file is the base and the managed value is laid on top, so a
 * managed change to a key the file holds is exported (install, where the
 * consumer's value wins, freezes such a key after the first export).
 * `catalog` is left out: it is desugared into `catalogs.default` before the
 * merge, and `effectiveManaged` applies `local.catalog` to that catalog and
 * keeps the file's own entries under it.
 */
const MAP_EXPORT_STRATEGIES: ReadonlyMap<string, Strategy> = new Map(
	Object.entries(FIELD_REGISTRY).flatMap(([name, p]) => {
		const strategy = MAP_STRATEGIES[p.strategy];
		return strategy === undefined || name === "catalog" ? [] : [[name, strategy] as const];
	}),
);

/**
 * Map fields (`mapChildWins` and `sectionMerge` in `FIELD_REGISTRY`) whose
 * file-only keys `export` keeps; on a key both hold the managed value wins.
 * A deliberate consumer value goes in `local`; `local: { strategy: "rewrite" }`
 * opts a field back into overwrite.
 *
 * @internal
 */
export const MAP_EXPORT_FIELDS: ReadonlySet<string> = new Set(MAP_EXPORT_STRATEGIES.keys());

/** The key names a `difference` value lists: an array of names, or a map's keys. */
const namesOf = (value: unknown): string[] =>
	Array.isArray(value) ? value.map(String) : isMapping(value) ? Object.keys(value) : [];

/**
 * `map` without the keys `names` lists: an array of key names, or a map whose
 * keys are removed. A non-map input (nothing managed, nothing in the file)
 * stays absent rather than becoming an empty map.
 */
function withoutKeys(map: unknown, names: unknown): Record<string, unknown> | undefined {
	if (!isMapping(map)) return undefined;
	const out: Record<string, unknown> = { ...map };
	for (const k of namesOf(names)) delete out[k];
	return out;
}

/**
 * Union/difference two records or two arrays; managed is the left operand. A
 * difference on a record takes the keys to remove as a list or as a map.
 */
function combine(managed: unknown, value: unknown, strategy: "union" | "difference"): unknown {
	if (strategy === "difference" && isMapping(managed)) return withoutKeys(managed, value);
	if (Array.isArray(managed) || Array.isArray(value)) {
		const m = Array.isArray(managed) ? managed : [];
		const v = Array.isArray(value) ? value : [];
		// Elements compare structurally (Equal), so equal objects dedupe and match whatever their key order.
		return strategy === "union" ? Arr.dedupe(Arr.appendAll(m, v)) : Arr.difference(m, v);
	}
	const m = Predicate.isObject(managed) ? managed : {};
	const v = Predicate.isObject(value) ? value : {};
	return strategy === "union" ? { ...m, ...v } : {};
}

/** Union the file's value into `value`; records of string arrays union per key, as the runtime does. */
function unionFile(value: unknown, parsed: unknown): unknown {
	if (isMapping(parsed) && (value === undefined || isMapping(value))) {
		return unionRecord((value ?? {}) as Record<string, readonly string[]>, parsed as Record<string, readonly string[]>);
	}
	return combine(value, parsed, "union");
}

/** The entries of the file's `overrides` whose value uses one of `protocols`. */
function preservedOverrides(parsed: unknown, protocols: readonly string[]): Record<string, unknown> {
	if (!isMapping(parsed)) return {};
	return Object.fromEntries(
		Object.entries(parsed).filter(([, v]) => typeof v === "string" && protocols.some((p) => v.startsWith(`${p}:`))),
	);
}

/**
 * The managed `overrides` with the family-generated keys giving way, as they do
 * at install, to what `local` adds and what is kept from the file. A key a
 * `difference` names removes the generated key for its edge, however spelled.
 */
function yieldOverrides(
	managed: unknown,
	value: unknown,
	strategy: "union" | "difference" | undefined,
	preserved: Record<string, unknown>,
	generated: readonly string[],
): unknown {
	if (!isMapping(managed)) return managed;
	let out = managed;
	if (strategy === "difference") {
		for (const key of namesOf(value)) {
			const yielded = yieldGenerated(out, { [key]: "" }, generated);
			if (yielded.replaced.length > 0) out = yielded.managed;
		}
	}
	const added = strategy === "union" && isMapping(value) ? value : {};
	return yieldGenerated(out, { ...added, ...preserved }, generated).managed;
}

/**
 * Compute the effective value of one field from the managed value, the
 * `config.local[field]` directive (or bare value / undefined), and the parsed
 * existing-file value. For `overrides`, file-protocol entries are preserved
 * from `parsed` (default list unless the directive sets `preserve`), and the
 * `generated` keys give way to a `local` or preserved key for the same edge.
 * With no managed `overrides`, a `union`, `merge` or `difference` acts on the
 * file's own map, so the entries the directive does not name are kept.
 *
 * @internal
 */
export function applyLocalDirective(
	managedInput: unknown,
	raw: unknown,
	parsed: unknown,
	field: string,
	generated: readonly string[] = [],
): unknown {
	const directive = isLocalDirective(raw)
		? (raw as {
				preserve?: readonly string[];
				value?: unknown;
				strategy?: "union" | "difference" | "merge" | "rewrite";
			})
		: { value: raw };

	const strat = directive.strategy === "merge" ? "union" : directive.strategy;
	// Nothing managed: the file's map is what the directive adds to or removes from.
	const onFile =
		field === "overrides" &&
		managedInput === undefined &&
		strat !== undefined &&
		strat !== "rewrite" &&
		directive.value !== undefined &&
		isMapping(parsed);
	// A difference on the file's own map may name a protocol entry, so none is copied back.
	const protocols = onFile && strat === "difference" ? [] : (directive.preserve ?? DEFAULT_PRESERVE);
	const preserved = field === "overrides" ? preservedOverrides(parsed, protocols) : undefined;
	const managed = onFile
		? parsed
		: preserved === undefined
			? managedInput
			: yieldOverrides(managedInput, directive.value, strat === "rewrite" ? undefined : strat, preserved, generated);

	// 1. base value: overwrite / union / difference / merge / rewrite-passthrough
	let result: unknown;
	if (strat && strat !== "rewrite" && directive.value !== undefined) {
		result = combine(managed, directive.value, strat);
	} else if (directive.value !== undefined && directive.strategy !== "rewrite") {
		result = directive.value; // overwrite
	} else {
		result = managed; // passthrough (rewrite, or default preserve only)
	}

	// 1b. union fields keep the existing file's entries. A difference subtracts from
	// (managed ∪ file), so a subtracted entry does not reappear from the file.
	if (UNION_EXPORT_FIELDS.has(field) && directive.strategy !== "rewrite" && parsed !== undefined) {
		if (directive.strategy === "difference" && directive.value !== undefined) {
			result = combine(unionFile(managed, parsed), directive.value, "difference");
		} else {
			result = unionFile(result, parsed);
		}
	}

	// 1c. map fields keep the file-only keys through the runtime strategy, the file
	// as base and the managed value on top, so the managed value wins on a shared
	// key. A difference removes keys from (file merged with managed), so a removed
	// key does not reappear from the file.
	const mapStrategy = MAP_EXPORT_STRATEGIES.get(field);
	if (mapStrategy !== undefined && directive.strategy !== "rewrite") {
		const mergeFile = (value: unknown): unknown =>
			isMapping(parsed) && (value === undefined || isMapping(value))
				? mapStrategy(parsed, value, { rootName: undefined }).merged
				: value;
		if (directive.strategy === "difference" && directive.value !== undefined) {
			result = withoutKeys(mergeFile(managed), directive.value);
		} else {
			result = mergeFile(result);
		}
	}

	// 2. preserve (overrides only)
	if (preserved !== undefined) {
		// Neither side gives a value, so the file's own map stays whole.
		if (result === undefined) return undefined;
		const base: Record<string, unknown> = { ...(Predicate.isObject(result) ? result : {}), ...preserved };
		if (Object.keys(base).length === 0 && managed === undefined) return undefined;
		return base;
	}

	return result;
}
