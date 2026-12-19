/** One package of an `overrides` key, with its range as written. */
interface Segment {
	readonly name: string;
	readonly range: string | undefined;
}

/**
 * An `overrides` key taken apart; `parent` is absent for a global selector.
 *
 * @internal
 */
export interface OverrideEdge {
	readonly parent: Segment | undefined;
	readonly target: Segment;
	readonly depType: "prod" | "optional" | "peer" | undefined;
}

/** A package name or a glob over one, such as `@scope/*`. */
const NAME = /^(?:@[\w\-.!~*'()]+\/)?[\w\-.!~*'()]+$/;

function segmentOf(text: string): Segment | undefined {
	const trimmed = text.trim();
	const at = trimmed.indexOf("@", 1);
	const name = at === -1 ? trimmed : trimmed.slice(0, at);
	const range = at === -1 ? undefined : trimmed.slice(at + 1);
	return NAME.test(name) && !range?.includes(":") ? { name, range } : undefined;
}

/**
 * Read one `overrides` key as pnpm does, or `undefined` when pnpm refuses it.
 * The parent ends at the first `>` not preceded by a space, `|` or `@`, so the
 * `>` of a range (`a@>=1 <2>b`) does not split it. Written here because the
 * shipped pnpmfile has no dependencies; the tests hold it to the kit's
 * `OverrideKey`.
 *
 * @internal
 */
export function parseOverrideKey(key: string): OverrideEdge | undefined {
	const typed = /^(.*[^@]):(prod|optional|peer)$/s.exec(key.trim());
	const selector = typed?.[1] ?? key.trim();
	const depType = typed?.[2] as OverrideEdge["depType"];
	const split = selector.search(/[^ |@]>/) + 1;
	const parent = split === 0 ? undefined : segmentOf(selector.slice(0, split));
	const target = segmentOf(selector.slice(split === 0 ? 0 : split + 1));
	if (target === undefined || (split !== 0 && parent === undefined)) return undefined;
	// `pkg@` is a selector of its own: no parent, type or glob.
	if (parent?.range === "") return undefined;
	if (target.range === "" && (parent !== undefined || depType !== undefined || target.name.includes("*"))) {
		return undefined;
	}
	return { parent, target, depType };
}

const sameNames = (a: OverrideEdge, b: OverrideEdge): boolean =>
	a.parent?.name === b.parent?.name && a.target.name === b.target.name;

const sameRanges = (a: OverrideEdge, b: OverrideEdge): boolean =>
	a.parent?.range === b.parent?.range && a.target.range === b.target.range;

/**
 * Make the generated keys of `managed` give way to the keys of `child`, which
 * the caller then lays over the result.
 *
 * @remarks
 * A family generates `own>effect:prod`, and pnpm ranks a `:prod` selector above
 * an untyped one for the same edge, so a key that is merely laid beside it can
 * lose. Each generated key is compared with the child keys that name the same
 * parent and target:
 *
 * - An untyped or `:prod` key with the same ranges replaces the generated one.
 * - An untyped key with a different range on either side makes the generated
 *   key untyped (`own>effect`), so pnpm's specificity ranking decides and the
 *   edges outside that range stay pinned. On those edges the untyped generated
 *   key also rewrites the owner's declared peer range, which `:prod` leaves
 *   alone.
 * - A `:prod` key with a different range ranks level with the generated one,
 *   and a `:peer` or `:optional` key names a different edge: neither changes it.
 *
 * A key that does not parse changes nothing, and a managed key not listed in
 * `generated` is left as written.
 *
 * @param generated - The keys of `managed` that a family generated.
 * @returns `managed` after that, and each child key that replaced a generated
 * one with the value it replaced.
 *
 * @internal
 */
export function yieldGenerated<V>(
	managed: Readonly<Record<string, V>>,
	child: Readonly<Record<string, unknown>>,
	generated: readonly string[],
): { managed: Record<string, V>; replaced: ReadonlyArray<{ readonly key: string; readonly managedValue: V }> } {
	const rivals = Object.keys(child).flatMap((key) => {
		const edge = parseOverrideKey(key);
		return edge !== undefined && (edge.depType === undefined || edge.depType === "prod") ? [{ key, edge }] : [];
	});
	const replaced: Array<{ key: string; managedValue: V }> = [];
	const kept = Object.entries(managed).flatMap(([key, value]): Array<[string, V]> => {
		const edge = generated.includes(key) ? parseOverrideKey(key) : undefined;
		if (edge === undefined) return [[key, value]];
		const named = rivals.filter((rival) => sameNames(edge, rival.edge));
		const same = named.filter((rival) => sameRanges(edge, rival.edge));
		if (same.length > 0) {
			replaced.push(...same.map((rival) => ({ key: rival.key, managedValue: value })));
			return [];
		}
		const untyped = named.some((rival) => rival.edge.depType === undefined);
		return [[untyped ? key.replace(/:prod\s*$/, "") : key, value]];
	});
	return { managed: Object.fromEntries(kept), replaced };
}
