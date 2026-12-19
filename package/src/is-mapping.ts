import { Predicate } from "effect";

/**
 * True for an object that is not an array, narrowed to string keys: what YAML
 * and a config literal call a mapping.
 *
 * @internal
 */
export const isMapping = (value: unknown): value is Record<string, unknown> => Predicate.isObject(value);
