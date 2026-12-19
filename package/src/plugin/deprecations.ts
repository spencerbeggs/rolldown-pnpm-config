/**
 * Build-time conversion of the deprecated spellings pnpm 13 no longer reads.
 * pnpm 12 deprecates a setting and names its successor; where the successor
 * does the same thing, the config is stored under the successor, so the hook
 * delivers the form both majors read. The kit decides which settings those
 * are and does the move; this module only picks the settings, keeps the
 * `{ value, enforcement }` wrapper around them, and words the result.
 *
 * @packageDocumentation
 */

import { isDeepStrictEqual } from "node:util";
import type { PnpmSettingConversion } from "@effected/pnpm/settings";
import { PnpmSettingsCatalog } from "@effected/pnpm/settings";
import { Option } from "effect";
import { FIELD_REGISTRY } from "../registry.js";
import { isWrappedField } from "./second-forms.js";

/**
 * Successors the hook must deliver flat: a conversion into either of them
 * would hide the value from the runtime's own merge of `overrides` and
 * `catalog`.
 */
const FLAT_SUCCESSORS: ReadonlySet<string> = new Set(["overrides", "catalog"]);

/**
 * The setting, or key inside one (`audit.level`), that replaces `setting` when
 * pnpm says the replacement does the same thing; `undefined` otherwise.
 *
 * @internal
 */
export function sameSuccessorOf(setting: string): string | undefined {
	if (!Object.hasOwn(PnpmSettingsCatalog.entries, setting)) return undefined;
	return PnpmSettingsCatalog.entries[setting as keyof typeof PnpmSettingsCatalog.entries].deprecation.pipe(
		Option.filter((deprecation) => deprecation.successorBehavior === "same"),
		Option.flatMap((deprecation) => deprecation.successor),
		Option.getOrUndefined,
	);
}

/** The top-level setting a successor path names: `audit` for `audit.level`. */
const topOf = (path: string): string => path.split(".")[0] ?? path;

/**
 * Deprecated settings this plugin manages whose successor does the same thing
 * and is a managed setting of its own, mapped to that successor's top-level
 * name. Chosen by rule from the kit, so a setting pnpm deprecates later is
 * picked up without a list here.
 */
function convertibleSettings(): ReadonlyMap<string, string> {
	const found = new Map<string, string>();
	for (const setting of Object.keys(FIELD_REGISTRY)) {
		const successor = sameSuccessorOf(setting);
		if (successor === undefined) continue;
		const top = topOf(successor);
		if (top === setting || FLAT_SUCCESSORS.has(top) || !Object.hasOwn(FIELD_REGISTRY, top)) continue;
		found.set(setting, top);
	}
	return found;
}

/** An authored field with its wrapper taken apart. */
interface Authored {
	readonly value: unknown;
	readonly enforcement?: string;
	/** Wrapper keys other than `value` and `enforcement`, kept as authored. */
	readonly extras: Readonly<Record<string, unknown>>;
}

function unwrap(input: unknown): Authored {
	if (!isWrappedField(input)) return { value: input, extras: {} };
	const { value, enforcement, ...extras } = input as { value: unknown; enforcement?: string };
	return { value, ...(enforcement !== undefined ? { enforcement } : {}), extras };
}

const quote = (paths: ReadonlyArray<string>): string => paths.map((path) => `\`${path}\``).join(" and ");

function warningFor(conversion: PnpmSettingConversion): string {
	const lead = `\`${conversion.setting}\` is deprecated in pnpm 12 and not read by pnpm 13;`;
	return conversion.outcome === "dropped"
		? `${lead} it was removed because its value is what pnpm does without it.`
		: `${lead} it was converted to ${quote(conversion.to)}.`;
}

/**
 * Run the kit over the settings in `successors` and the successors they land
 * in, as plain values. A setting the kit takes only in part (`auditConfig`
 * with a key pnpm does not read) is left out and the run repeated, so such a
 * setting is converted none at all and stays as authored.
 */
function convert(config: Readonly<Record<string, unknown>>, successors: Map<string, string>) {
	for (;;) {
		const authored = new Map<string, Authored>();
		const document: Record<string, unknown> = {};
		for (const name of new Set([...successors.keys(), ...successors.values()])) {
			if (config[name] === undefined) continue;
			const field = unwrap(config[name]);
			authored.set(name, field);
			document[name] = field.value;
		}
		const result = PnpmSettingsCatalog.convertDeprecated(document, 12);
		const partial = result.converted.filter((conversion) => Object.hasOwn(result.settings, conversion.setting));
		if (partial.length === 0) return { authored, result };
		for (const conversion of partial) successors.delete(conversion.setting);
	}
}

/**
 * Move each safely convertible deprecated setting under its successor.
 *
 * @remarks
 * A setting is converted when the kit says its successor does the same thing
 * and the successor's top-level setting is managed here, other than
 * `overrides` and `catalog`, which stay flat. `peerDependencyRules` is never
 * converted: the kit reports its successor as behaving differently. A setting
 * the kit can convert only in part stays as authored, so validation names it.
 * A wrapped field keeps its `enforcement` and other wrapper options on the
 * successor. The result carries one warning for each setting taken out, and
 * `origins` names, for each successor, the settings that were moved into it.
 *
 * @param config - The authored config, after the second forms are desugared.
 * @throws `Error` when a deprecated setting and its successor are both set,
 * or when settings that merge into one successor carry different enforcement
 * or wrapper options; there is no order between them to pick a winner by.
 *
 * @internal
 */
export function modernize(config: Readonly<Record<string, unknown>>): {
	config: Record<string, unknown>;
	warnings: readonly string[];
	origins: Readonly<Record<string, readonly string[]>>;
} {
	const successors = new Map<string, string>();
	for (const [setting, top] of convertibleSettings()) {
		if (config[setting] !== undefined) successors.set(setting, top);
	}
	if (successors.size === 0) return { config: { ...config }, warnings: [], origins: {} };

	// The kit sees only the settings it may convert and the successors they
	// land in, so nothing else in the config is judged here.
	const { authored, result } = convert(config, successors);

	const out: Record<string, unknown> = { ...config };
	const sources = new Map<string, string[]>();
	for (const conversion of result.converted) {
		if (conversion.outcome === "superseded") {
			const to = conversion.to.map((path) => `\`${path}\``).join(", ");
			throw new Error(
				`\`${conversion.setting}\` is ignored by pnpm when ${to} is set; move its entries into ${to} and remove \`${conversion.setting}\`.`,
			);
		}
		delete out[conversion.setting];
		if (conversion.outcome === "dropped") continue;
		const top = successors.get(conversion.setting) as string;
		sources.set(top, [...(sources.get(top) ?? []), conversion.setting]);
	}

	for (const [top, settings] of sources) {
		const parts = [...settings, ...(authored.has(top) ? [top] : [])].map((name) => ({
			name,
			field: authored.get(name) as Authored,
		}));
		const enforced = parts.filter((part) => part.field.enforcement !== undefined);
		const first = enforced[0];
		const clash = enforced.find((part) => part.field.enforcement !== first?.field.enforcement);
		if (first !== undefined && clash !== undefined) {
			throw new Error(
				`\`${first.name}\` (${first.field.enforcement}) and \`${clash.name}\` (${clash.field.enforcement}) are set into \`${top}\` with different enforcement; give them one enforcement, or write \`${top}\` directly.`,
			);
		}
		const extras: Record<string, unknown> = {};
		const owners = new Map<string, string>();
		for (const part of parts) {
			for (const [key, value] of Object.entries(part.field.extras)) {
				const owner = owners.get(key);
				if (owner !== undefined && !isDeepStrictEqual(extras[key], value)) {
					throw new Error(
						`\`${owner}\` and \`${part.name}\` are set into \`${top}\` with different ${key}; give them the same ${key}, or write \`${top}\` directly.`,
					);
				}
				owners.set(key, part.name);
				extras[key] = value;
			}
		}
		const value = result.settings[top];
		out[top] =
			first !== undefined || Object.keys(extras).length > 0
				? { value, ...(first !== undefined ? { enforcement: first.field.enforcement } : {}), ...extras }
				: value;
	}

	return {
		config: out,
		warnings: result.converted.map(warningFor),
		origins: Object.fromEntries(sources),
	};
}
