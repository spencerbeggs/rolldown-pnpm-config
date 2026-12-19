import type { PnpmMajor } from "@effected/pnpm/settings";
import { Predicate } from "effect";

/** The lowest major a version or range names: `12` for `>=12.28 <14`. */
function firstMajor(version: unknown): number | undefined {
	const digits = typeof version === "string" ? /\d+/.exec(version)?.[0] : undefined;
	return digits === undefined ? undefined : Number(digits);
}

/** The version of pnpm a root manifest pins: `devEngines.packageManager` first, then `packageManager`. */
function pinnedPnpm(rootManifest: unknown): number | undefined {
	if (!Predicate.isObject(rootManifest)) return undefined;
	const { devEngines, packageManager } = rootManifest as Record<string, unknown>;
	const declared = Predicate.isObject(devEngines) ? (devEngines as Record<string, unknown>).packageManager : undefined;
	for (const entry of Array.isArray(declared) ? declared : [declared]) {
		if (!Predicate.isObject(entry)) continue;
		const { name, version } = entry as Record<string, unknown>;
		const major = name === "pnpm" ? firstMajor(version) : undefined;
		if (major !== undefined) return major;
	}
	return typeof packageManager === "string" && packageManager.startsWith("pnpm@")
		? firstMajor(packageManager.slice("pnpm@".length))
		: undefined;
}

/**
 * The pnpm major whose spellings `export` writes, from the repository's root
 * `package.json`: 13 when the pinned pnpm is 13 or later, else 12.
 *
 * @internal
 */
export function targetMajor(rootManifest: unknown): PnpmMajor {
	return (pinnedPnpm(rootManifest) ?? 12) >= 13 ? 13 : 12;
}
