import { yieldGenerated } from "../override-keys.js";
import type { Divergence, ManifestOptions, Strategy } from "../types.js";
import { unionSort } from "./arrays.js";

const overrideDivergence = (setting: string, managedValue: string, localValue: string): Divergence => ({
	setting,
	managedValue,
	localValue,
	detail: "Local version overrides the managed version.",
	kind: "override",
});

/**
 * Child wins per key over a managed string map; any differing key is reported
 * as an override divergence under `<prefix>.<key>`.
 *
 * @internal
 */
export function mergeMapDetect(
	prefix: string,
	managed: Record<string, string>,
	child: Record<string, string>,
): { merged: Record<string, string>; divergences: Divergence[] } {
	const merged: Record<string, string> = { ...managed };
	const divergences: Divergence[] = [];
	for (const [k, childVersion] of Object.entries(child)) {
		const managedVersion = managed[k];
		if (managedVersion !== undefined && managedVersion !== childVersion) {
			divergences.push(overrideDivergence(`${prefix}.${k}`, managedVersion, childVersion));
		}
		merged[k] = childVersion;
	}
	return { merged, divergences };
}

/**
 * Security overrides: child wins per key; any diff → override divergence.
 * Merge overrides, flagging local divergences. The keys a family generated
 * (`options.generated`) also give way to a child key for the same edge that is
 * spelled differently; see {@link yieldGenerated}.
 *
 * @internal
 */
export const overrides: Strategy = (base, local, _ctx, options) => {
	const child = (local ?? {}) as Record<string, string>;
	const { managed, replaced } = yieldGenerated(
		(base ?? {}) as Record<string, string>,
		child,
		(options as ManifestOptions | undefined)?.generated ?? [],
	);
	const { merged, divergences } = mergeMapDetect("overrides", managed, child);
	for (const { key, managedValue } of replaced) {
		const localValue = child[key] as string;
		if (localValue !== managedValue) {
			divergences.push(overrideDivergence(`overrides.${key}`, managedValue, localValue));
		}
	}
	return { merged, divergences };
};

/**
 * peerDependencyRules: `allowedVersions` is override-detected; `ignoreMissing`
 * and `allowAny` are unioned + sorted. Merges peer-dependency rules,
 * flagging version overrides.
 *
 * @internal
 */
export const peerDependencyRules: Strategy = (base, local) => {
	const managed = (base ?? {}) as {
		allowedVersions?: Record<string, string>;
		ignoreMissing?: string[];
		allowAny?: string[];
	};
	const child = (local ?? {}) as typeof managed;
	const av = mergeMapDetect(
		"peerDependencyRules.allowedVersions",
		managed.allowedVersions ?? {},
		child.allowedVersions ?? {},
	);
	return {
		merged: {
			allowedVersions: av.merged,
			ignoreMissing: unionSort(managed.ignoreMissing ?? [], child.ignoreMissing),
			allowAny: unionSort(managed.allowAny ?? [], child.allowAny),
		},
		divergences: av.divergences,
	};
};
