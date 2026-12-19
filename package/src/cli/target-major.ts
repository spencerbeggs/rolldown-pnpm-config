import type { PnpmMajor } from "@effected/pnpm/settings";
import { Predicate } from "effect";
import { parseRange } from "../semver-util.js";

/** The lowest major `range` allows, or `undefined` when it sets no minimum or is not a range. */
function minimumMajor(range: string): number | undefined {
	const minimums = (parseRange(range)?.sets ?? []).map((set) => {
		const floors = set.filter(({ operator }) => operator !== "<" && operator !== "<=");
		return floors.length === 0 ? 0 : Math.max(...floors.map(({ version }) => version.major));
	});
	return minimums.length === 0 ? undefined : Math.min(...minimums);
}

/** The pnpm version or range a root manifest pins: `devEngines.packageManager` first, then `packageManager`. */
function pinnedPnpm(rootManifest: unknown): string | undefined {
	if (!Predicate.isObject(rootManifest)) return undefined;
	const { devEngines, packageManager } = rootManifest as Record<string, unknown>;
	const declared = Predicate.isObject(devEngines) ? (devEngines as Record<string, unknown>).packageManager : undefined;
	for (const entry of Array.isArray(declared) ? declared : [declared]) {
		if (!Predicate.isObject(entry)) continue;
		const { name, version } = entry as Record<string, unknown>;
		if (name === "pnpm" && typeof version === "string") return version;
	}
	return typeof packageManager === "string" && packageManager.startsWith("pnpm@")
		? packageManager.slice("pnpm@".length)
		: undefined;
}

/**
 * The pnpm major whose spellings `export` writes, from the repository's root
 * `package.json`: 13 when the lowest pnpm it allows is 13 or later, else 12.
 *
 * @internal
 */
export function targetMajor(rootManifest: unknown): PnpmMajor {
	return (minimumMajor(pinnedPnpm(rootManifest) ?? "") ?? 12) >= 13 ? 13 : 12;
}
