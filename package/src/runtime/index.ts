import { isDeepStrictEqual } from "node:util";
import { excludeByRepo, resolveRootName } from "./ctx.js";
import type { Declared } from "./declared.js";
import { readDeclared } from "./declared.js";
import { applyEnforcement } from "./enforcement.js";
import { STRATEGY_TABLE } from "./strategies/table.js";
import type { Base, Divergence, Manifest, ManifestOptions, PnpmConfig, PnpmHooks, RuntimeCtx } from "./types.js";
import { formatOverrideWarning, formatSecurityWarning } from "./warnings.js";

export * from "./types.js";

/**
 * True when `incoming` counts as a default pnpm pre-filled: it equals one, and
 * no file or variable the setting is read from declares it. A source that
 * cannot be scanned counts as declaring it. A command-line flag set to the
 * default is taken for the default, since a hook cannot see flags.
 */
function isPrefilled(incoming: unknown, options: ManifestOptions | undefined, declared: Declared | undefined): boolean {
	const { prefilled, declaredAs = [], declaredSources = [] } = options ?? {};
	if (incoming === undefined || prefilled === undefined || declared === undefined) return false;
	if (!prefilled.some((value) => isDeepStrictEqual(value, incoming))) return false;
	return !(["workspace", ...declaredSources] as const).some((source) => declaredAs.some(declared[source]));
}

/**
 * Build the pnpm hooks from frozen base data + a field→strategy manifest.
 * Zero dependencies — bundled verbatim into the shipped pnpmfile.
 *
 * @remarks
 * pnpm hands the hook its own defaults as if they were set. A managed value
 * wins over a fixed default unless the consumer's `pnpm-workspace.yaml`, global
 * config or environment declares the setting. A hook cannot see command-line
 * flags: one set to any other value is kept, but one that repeats the default
 * loses to the managed value. A default pnpm computes (`networkConcurrency`) is
 * never replaced, because it looks the same as a flag.
 *
 * `updateConfig` deliberately has no catch-and-fall-back-to-local guard: an
 * `error`-enforced divergence throws `EnforcementError`, which is meant to
 * propagate and fail the install. If a swallow-guard is ever added here, it MUST
 * rethrow `EnforcementError` (check `err instanceof EnforcementError` /
 * `err.name === "EnforcementError"`) rather than fall back to the local config.
 *
 * @public
 */
export function createHooks(base: Base, manifest: Manifest, name: string): PnpmHooks {
	return {
		updateConfig(config) {
			const ctx: RuntimeCtx = { rootName: resolveRootName(config) };
			const out: PnpmConfig = { ...config };
			const usesDefaults = Object.values(manifest).some((entry) => entry.options?.prefilled !== undefined);
			const declared = usesDefaults ? readDeclared(config) : undefined;
			const allOverrides: Divergence[] = [];
			const allSecurity: Divergence[] = [];
			for (const [field, entry] of Object.entries(manifest)) {
				const strategy = STRATEGY_TABLE[entry.strategy];
				if (!strategy) continue;
				const prefilled = isPrefilled(config[field], entry.options, declared);
				const local = prefilled ? undefined : config[field];
				const result = strategy(base[field], local, ctx, entry.options);
				// Apply any data-driven refine (e.g. excludeByRepo on publicHoistPattern)
				// to the merged value before enforcement.
				let merged = result.merged;
				const byRepo = entry.options?.excludeByRepo as Record<string, string[]> | undefined;
				if (byRepo && Array.isArray(merged)) {
					merged = excludeByRepo(merged as string[], ctx, byRepo);
				}
				// Field-agnostic strategies (securityFlag/securityMin) emit setting:"";
				// fill it with the field name here, where the name is known.
				const named = result.divergences.map((d) => (d.setting === "" ? { ...d, setting: field } : d));
				const { value, overrides, security } = applyEnforcement(
					field,
					{ merged, divergences: named },
					entry.enforcement,
				);
				allOverrides.push(...overrides);
				allSecurity.push(...security);
				// An empty merge result is left out, unless pnpm's default would then stay in its place.
				const empty = typeof value === "object" && value !== null && Object.keys(value).length === 0;
				if (value !== undefined && (prefilled || !empty)) {
					out[field] = value;
				}
			}
			const ob = formatOverrideWarning(allOverrides, name);
			if (ob) console.warn(ob);
			const sb = formatSecurityWarning(allSecurity, name);
			if (sb) console.warn(sb);
			return out;
		},
	};
}
