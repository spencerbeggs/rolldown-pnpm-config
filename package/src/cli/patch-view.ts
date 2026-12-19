import { Predicate } from "effect";
import { flattenPatches, foldPatches, mixedSectionError } from "../patches/shape.js";

/**
 * The file view the merge reads, with the file's `patchedDependencies`
 * flattened to the package-to-path map the merge works on, and that map.
 * A pnpm 12 section or a `{ path, ... }` entry would otherwise be merged as a
 * path.
 *
 * @throws `Error` when the file holds section keys beside package entries.
 *
 * @internal
 */
export function flattenFilePatches(file: Record<string, unknown>): {
	readonly view: Record<string, unknown>;
	readonly paths: Record<string, unknown> | undefined;
} {
	const held = file.patchedDependencies;
	if (held === undefined) return { view: file, paths: undefined };
	const mixed = mixedSectionError(held);
	if (mixed !== undefined) throw new Error(mixed);
	const paths = flattenPatches(held);
	return { view: { ...file, patchedDependencies: paths }, paths };
}

/**
 * Write the merged `patchedDependencies` of `effective` back in the form the
 * file holds it in, so what the plugin does not manage stays as it is (see
 * {@link foldPatches}). Mutates `effective`.
 *
 * @internal
 */
export function foldFilePatches(effective: Record<string, unknown>, file: Record<string, unknown>): void {
	const merged = effective.patchedDependencies;
	if (Predicate.isObject(merged)) {
		effective.patchedDependencies = foldPatches(file.patchedDependencies, merged as Record<string, unknown>);
	}
}
