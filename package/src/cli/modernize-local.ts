/**
 * The deprecated spellings in a plugin's `local` block. Managed settings are
 * held under their successors, so a `local.auditLevel` has to act on the
 * managed `audit.level` or the repository's choice is lost. Pure.
 *
 * @packageDocumentation
 */

import { Predicate } from "effect";
import { FLAT_SUCCESSORS, sameSuccessorOf, topOf } from "../plugin/deprecations.js";
import { SUB_KEYS } from "../plugin/second-forms.js";
import { isLocalDirective } from "./local-merge.js";
import { convertWhole } from "./modernize-file.js";

type Settings = Record<string, unknown>;

interface Directive {
	readonly value?: unknown;
	readonly strategy?: "union" | "difference" | "merge" | "rewrite";
}

const isMap = (value: unknown): value is Settings => Predicate.isObject(value) && !Array.isArray(value);

const without = (map: Settings, keys: ReadonlyArray<string>): Settings =>
	Object.fromEntries(Object.entries(map).filter(([key]) => !keys.includes(key)));

/**
 * Give a setting pnpm renamed (`cleanupUnusedCatalogs`) the name its value is
 * merged under (`catalogPrune`). pnpm ignores the former name when both are set.
 */
function foldFormerNames(settings: Readonly<Settings>): Settings {
	const out = { ...settings };
	for (const [section, table] of Object.entries(SUB_KEYS)) {
		for (const [sub, spec] of Object.entries(table)) {
			if (typeof spec !== "object") continue;
			for (const name of Object.keys(settings)) {
				if (name === spec.setting || sameSuccessorOf(name) !== `${section}.${sub}`) continue;
				out[spec.setting] ??= out[name];
				delete out[name];
			}
		}
	}
	return out;
}

/** The three sides of one merge. */
interface Sides {
	readonly managed: Settings;
	readonly local: Settings;
	readonly file: Settings;
}

/** Remove `keys` from the section `top` of one side, when it is a mapping. */
function removeKeys(side: Settings, top: string, keys: ReadonlyArray<string>): void {
	const section = side[top];
	if (isMap(section)) side[top] = without(section, keys);
}

/**
 * Apply `local[setting]`, the deprecated spelling of `path`, to the section
 * `top` the managed value is held in, and take it out of `local`. A value the
 * kit does not convert stays in `local`, and is written under its own name.
 */
function applyDeprecated({ managed, local, file }: Sides, setting: string, path: string): void {
	const top = topOf(path);
	const raw = local[setting];
	const { value, strategy } = (isLocalDirective(raw) ? raw : { value: raw }) as Directive;
	const key = path === top ? undefined : path.slice(top.length + 1);

	if (strategy === "rewrite") {
		// Keep the managed value and drop the file's own, where there is a managed one.
		if (key === undefined) {
			if (managed[top] !== undefined) delete file[top];
		} else if (isMap(managed[top]) && managed[top][key] !== undefined) removeKeys(file, top, [key]);
		delete local[setting];
		return;
	}
	if (value === undefined) {
		delete local[setting];
		return;
	}

	// A difference may list key names; each gets a value so the kit can rename it.
	const named = strategy === "difference" && Array.isArray(value);
	const { settings, conversion } = convertWhole(
		{ [setting]: named ? Object.fromEntries(value.map((name) => [String(name), []])) : value },
		12,
	);
	const converted = conversion.converted[0];
	if (converted === undefined) return; // refused
	if (!Object.hasOwn(settings, setting)) delete local[setting];

	const section = settings[top];
	if (strategy === "difference") {
		const keys = isMap(section) ? Object.keys(section) : [];
		removeKeys(managed, top, keys);
		removeKeys(file, top, keys);
	} else if (converted.outcome === "dropped") {
		// pnpm's behaviour without the setting: undo the managed value.
		if (strategy === undefined && key !== undefined) removeKeys(managed, top, [key]);
	} else if (isMap(section) && isMap(managed[top]) && (key !== undefined || strategy !== undefined)) {
		managed[top] = { ...managed[top], ...section };
	} else {
		managed[top] = section;
	}
}

/**
 * Refuse, or fold, a deprecated spelling set beside its successor in the same
 * `local`. Plain values fold into one section as pnpm reads them together; with
 * a directive, or the same key twice, nothing says which should act first.
 *
 * @throws `Error` naming the two settings.
 */
function foldIntoSuccessor(local: Settings, setting: string, top: string): void {
	const directive = isLocalDirective(local[setting]) || isLocalDirective(local[top]);
	const { settings, conversion } = convertWhole({ [setting]: local[setting], [top]: local[top] }, 12);
	if (directive || conversion.converted.some(({ outcome }) => outcome === "superseded")) {
		throw new Error(
			`local: \`${setting}\` and \`${top}\` both set \`${top}\`; write it all under \`${top}\` and remove \`${setting}\`.`,
		);
	}
	delete local[setting];
	Object.assign(local, settings);
}

/**
 * Bring the managed settings, `local` and the file to one spelling before they
 * merge. Each deprecated key of `local` acts on the part of the successor it
 * stands for, as the same directive would: a value replaces that part,
 * `union` lays its keys over the section, `difference` removes them from the
 * managed and file values, and `rewrite` drops the file's own. The inputs are
 * not changed.
 *
 * @throws `Error` when `local` sets one section in both spellings.
 *
 * @internal
 */
export function modernizeLocal(
	managed: Readonly<Settings>,
	local: Readonly<Settings> | undefined,
	file: Readonly<Settings>,
): { managed: Settings; local: Settings | undefined; file: Settings } {
	const folded = foldFormerNames(managed);
	if (local === undefined) return { managed: folded, local, file: { ...file } };
	const sides: Sides = { managed: folded, local: foldFormerNames(local), file: { ...file } };
	for (const setting of Object.keys(sides.local)) {
		const path = sameSuccessorOf(setting);
		if (path === undefined || FLAT_SUCCESSORS.has(topOf(path)) || sides.local[setting] === undefined) continue;
		if (sides.local[topOf(path)] !== undefined) foldIntoSuccessor(sides.local, setting, topOf(path));
		else applyDeprecated(sides, setting, path);
	}
	return sides;
}
