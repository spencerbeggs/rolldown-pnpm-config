/**
 * Minimal pnpm config shape — only the fields this plugin reads/writes.
 *
 * @public
 */
export interface PnpmConfig {
	/** Named catalogs injected into pnpm's workspace configuration. */
	catalogs?: Record<string, Record<string, string>>;
	[key: string]: unknown;
}

/**
 * The pnpm pnpmfile hooks object.
 *
 * @public
 */
export interface PnpmHooks {
	/** Merges the frozen, managed config into the consumer's pnpm config. */
	updateConfig(config: PnpmConfig): PnpmConfig;
}

/**
 * A single detected difference between the managed value and the consumer's
 * local value, classified as either an override or a security loosening.
 *
 * @internal
 */
export interface Divergence {
	readonly setting: string;
	readonly managedValue: string;
	readonly localValue: string;
	readonly detail: string;
	readonly kind: "override" | "security";
}

/**
 * Per-install context resolved once and threaded into every strategy.
 *
 * @internal
 */
export interface RuntimeCtx {
	readonly rootName: string | undefined;
}

/**
 * The result of running a strategy: the merged value plus any divergences the
 * strategy detected along the way.
 *
 * @internal
 */
export interface StrategyResult {
	readonly merged: unknown;
	readonly divergences: readonly Divergence[];
}

/**
 * A pure merge function for one field: combine the managed base with the local
 * value, reporting any divergences.
 *
 * @internal
 */
export type Strategy = (
	base: unknown,
	local: unknown,
	ctx: RuntimeCtx,
	options?: Record<string, unknown>,
) => StrategyResult;

/**
 * How a field's divergences are enforced: silent, console warning, or a thrown
 * error that fails the install. Part of the public authoring API via
 * `FieldInput` and the runtime `createHooks` manifest.
 *
 * @public
 */
export type Enforcement = "absent" | "warn" | "error";

/**
 * A manifest entry's options: what the runtime needs to tell pnpm's own
 * pre-filled default from a value the consumer declared, plus any
 * strategy-specific option (e.g. a refine table).
 *
 * @remarks
 * pnpm fills a hook's input with its defaults, so an incoming value alone does
 * not say who chose it. With `prefilled` set, an incoming value that is only
 * that default, and that no source declares, gives way to the managed one.
 *
 * @public
 */
export interface ManifestOptions {
	/** The fixed defaults pnpm may pre-fill. */
	readonly prefilled?: readonly unknown[];
	/** Every spelling that declares the setting: a top-level key, or a section sub-key such as `overrides.unused`. */
	readonly declaredAs?: readonly string[];
	/** Where pnpm reads the setting besides `pnpm-workspace.yaml`, which always counts. */
	readonly declaredSources?: readonly ("global" | "env")[];
	/** The `overrides` keys a catalog family generated; they give way to a consumer's key for the same edge. */
	readonly generated?: readonly string[];
	readonly [option: string]: unknown;
}

/**
 * One field's manifest entry: which strategy merges it, how it is enforced, and
 * its {@link ManifestOptions}. Part of the public `createHooks` contract.
 *
 * @public
 */
export interface ManifestEntry {
	readonly strategy: string;
	readonly enforcement: Enforcement;
	readonly options?: ManifestOptions;
}

/**
 * The field → strategy/enforcement manifest emitted at build time and consumed
 * by the public `createHooks`.
 *
 * @public
 */
export type Manifest = Record<string, ManifestEntry>;

/**
 * The field → frozen value base emitted at build time and consumed by the
 * public `createHooks`.
 *
 * @public
 */
export type Base = Record<string, unknown>;
