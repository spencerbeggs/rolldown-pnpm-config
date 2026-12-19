/**
 * Writing `pnpm-workspace.yaml` in the spelling the pinned pnpm reads. The kit
 * decides which deprecated settings have an equivalent successor and does the
 * move; this module picks the settings that go through it, so nothing the
 * plugin does not manage is respelled. Pure.
 *
 * @packageDocumentation
 */

import type { PnpmMajor, PnpmSettingsConversion } from "@effected/pnpm/settings";
import { PnpmSettingsCatalog } from "@effected/pnpm/settings";
import { Predicate } from "effect";
import { FLAT_SUCCESSORS, sameSuccessorOf, topOf } from "../plugin/deprecations.js";
import { WORKSPACE_FIELDS } from "../registry.js";
import { nestsIn, respellForFile, withPrunePolicy } from "./respell.js";
import type { TargetPnpm } from "./target-pnpm.js";
import { overlayWorkspace } from "./workspace-overlay.js";

type Settings = Readonly<Record<string, unknown>>;

/**
 * The settings that hold one thing in several spellings, keyed by the current
 * one: `audit` with `auditLevel` and `auditConfig`. `catalogs` belongs with
 * `catalog`: pnpm 13 keeps the prune policy in each of them.
 */
const GROUPS: ReadonlyMap<string, ReadonlySet<string>> = (() => {
	const groups = new Map<string, Set<string>>();
	for (const setting of Object.keys(PnpmSettingsCatalog.entries)) {
		const successor = sameSuccessorOf(setting);
		if (successor === undefined) continue;
		const top = topOf(successor);
		groups.set(top, (groups.get(top) ?? new Set([top])).add(setting));
	}
	groups.get("catalog")?.add("catalogs");
	return groups;
})();

/** The members of every group holding a managed key, less the groups `except` names. */
function managedMembers(managed: ReadonlySet<string>, except: ReadonlySet<string>): ReadonlySet<string> {
	const members = new Set<string>();
	for (const [top, group] of GROUPS) {
		if (except.has(top) || ![...group].some((name) => managed.has(name))) continue;
		for (const name of group) members.add(name);
	}
	return members;
}

const pick = (settings: Settings, names: ReadonlySet<string>): Record<string, unknown> =>
	Object.fromEntries(Object.entries(settings).filter(([name]) => names.has(name)));

/**
 * `settings` after the kit's conversion, with each setting the kit took only
 * in part put back whole: an `auditConfig` holding a key pnpm does not read
 * keeps all of its keys, while the part pnpm reads also goes to `audit`, where
 * a managed `audit` would otherwise hide it.
 *
 * @remarks
 * The build's `convert` leaves such a setting out of the conversion instead, so
 * that validation refuses it. A workspace file holds the repository's own
 * settings: nothing in it may be lost, and nothing in it fails an export.
 *
 * @internal
 */
export function convertWhole(
	settings: Settings,
	major: PnpmMajor,
): { settings: Record<string, unknown>; conversion: PnpmSettingsConversion } {
	const conversion = PnpmSettingsCatalog.convertDeprecated(settings, major);
	const out: Record<string, unknown> = { ...conversion.settings };
	for (const { setting } of conversion.converted) {
		if (Object.hasOwn(out, setting)) out[setting] = settings[setting];
	}
	return { settings: out, conversion };
}

/**
 * The same settings with the default catalog under `catalog`, the one place
 * pnpm 12 has for a prune policy; `undefined` when it is not under
 * `catalogs.default`.
 */
function withDefaultUnderCatalog(settings: Settings): Record<string, unknown> | undefined {
	if (!Predicate.isObject(settings.catalogs)) return undefined;
	const { catalogs, ...rest } = settings;
	const { default: entries, ...named } = catalogs as Record<string, unknown>;
	if (!Predicate.isObject(entries)) return undefined;
	return { ...rest, catalog: entries, ...(Object.keys(named).length > 0 ? { catalogs: named } : {}) };
}

/**
 * Move each deprecated setting in a managed group to the spelling `major`
 * reads: `auditLevel` to `audit.level`, `warnUnusedOverrides` to
 * `overrides.unused`, `catalogPrune` to `catalog.unused` (pnpm 12) or to each
 * catalog's own `unused` (pnpm 13). On pnpm 12 a default catalog written as
 * `catalogs.default` moves to `catalog` when it has to hold the policy.
 *
 * @remarks
 * A group is managed when `managed` names any of its spellings. Everything
 * else in the file, and a setting the kit refuses to convert, stays as it is.
 *
 * @param flat - Groups to leave in the flat settings: `overrides` or `catalog`,
 * for a pnpm that may not read their nested form.
 *
 * @internal
 */
export function modernizeFile(
	merged: Record<string, unknown>,
	managed: ReadonlySet<string>,
	major: PnpmMajor,
	flat: ReadonlySet<string> = new Set(),
): Record<string, unknown> {
	const members = managedMembers(managed, flat);
	const settings = pick(merged, members);
	let result = convertWhole(settings, major);
	if (result.conversion.unconverted.some(({ reason }) => reason === "Conflict")) {
		const moved = withDefaultUnderCatalog(settings);
		if (moved !== undefined) result = convertWhole(moved, major);
	}
	return { ...Object.fromEntries(Object.entries(merged).filter(([name]) => !members.has(name))), ...result.settings };
}

/**
 * The workspace file as read, with the deprecated spellings of the managed
 * sections (`audit`, `update`, `sideEffectsCache`) converted before anything
 * merges into them, so a file's `updateConfig.ignoreDependencies` still joins
 * a managed ignore list. `overrides` and `catalog` are left alone: the merge
 * reads them flat, and {@link composeFile} writes them back.
 *
 * @internal
 */
export function modernizeParsed(
	parsed: Record<string, unknown>,
	managed: ReadonlySet<string>,
): Record<string, unknown> {
	const members = managedMembers(managed, FLAT_SUCCESSORS);
	// The majors differ only in where a catalog's policy goes, which is not converted here.
	const { settings } = convertWhole(pick(parsed, members), 12);
	return { ...Object.fromEntries(Object.entries(parsed).filter(([name]) => !members.has(name))), ...settings };
}

/**
 * The settings `export` writes: the plugin's managed ones and the workspace
 * settings `local` sets. An empty `catalogs`, which every plugin has, does not
 * count.
 *
 * @internal
 */
export function writtenKeys(managed: Settings, local: Settings | undefined): ReadonlySet<string> {
	const isWritten = ([name, value]: [string, unknown]): boolean =>
		value !== undefined &&
		WORKSPACE_FIELDS.has(name) &&
		!(name === "catalogs" && Predicate.isObject(value) && Object.keys(value).length === 0);
	return new Set([...Object.entries(managed), ...Object.entries(local ?? {})].filter(isWritten).map(([name]) => name));
}

/**
 * The keys the diff tags as coming from `local`, under the name they are
 * written with: `local.auditLevel` tags `audit`.
 *
 * @internal
 */
export function localDiffKeys(local: Settings | undefined): ReadonlySet<string> {
	const keys = Object.keys(local ?? {}).filter((name) => WORKSPACE_FIELDS.has(name));
	const tops = keys.flatMap((name) => {
		const top = topOf(sameSuccessorOf(name) ?? name);
		return FLAT_SUCCESSORS.has(top) ? [] : [top];
	});
	return new Set([...keys, ...tops]);
}

/**
 * The file `export` writes and `preview` shows: the effective fields respelled
 * for the file, laid over it, then moved to the spelling `target` reads. The
 * nested `overrides` and `catalog` forms are written only when every pnpm the
 * repository allows reads them, or the file already uses that form; otherwise
 * those settings stay flat. A prune policy the plugin or `local` sets applies
 * to every catalog in the file; with none, each catalog keeps its own.
 *
 * @param effective - What `effectiveManaged` returned.
 * @param parsed - The file after {@link modernizeParsed}.
 * @param written - See {@link writtenKeys}.
 *
 * @internal
 */
export function composeFile(
	effective: Record<string, unknown>,
	parsed: Record<string, unknown>,
	written: ReadonlySet<string>,
	target: TargetPnpm,
): Record<string, unknown> {
	const { effective: spelled, parsed: base } = respellForFile(effective, parsed);
	const merged = overlayWorkspace(spelled, base);
	const prune = effective.catalogPrune;
	const flat = new Set(
		(["overrides", "catalog"] as const).filter((setting) => !target.nestedForms && !nestsIn(parsed, setting)),
	);
	return modernizeFile(
		typeof prune === "boolean" ? withPrunePolicy(merged, prune) : merged,
		written,
		target.major,
		flat,
	);
}
