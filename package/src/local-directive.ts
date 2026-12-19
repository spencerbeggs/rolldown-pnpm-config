import { Predicate } from "effect";

const DIRECTIVE_KEYS: ReadonlySet<string> = new Set(["preserve", "value", "strategy"]);

/**
 * True when `v` is the `{ preserve?, value?, strategy? }` directive form: a
 * non-array object whose keys are a non-empty subset of the directive keys.
 * A record with any foreign key (e.g. a real override entry) is a bare value.
 *
 * @internal
 */
export function isLocalDirective(v: unknown): boolean {
	if (!Predicate.isObject(v)) return false;
	const keys = Object.keys(v);
	return keys.length > 0 && keys.every((k) => DIRECTIVE_KEYS.has(k));
}
