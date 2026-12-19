import { Effect } from "effect";
import type { Plugin } from "rolldown";
import type { PluginConfig } from "../define-plugin.js";
import { withResolvedBuildPatches } from "../patches/build.js";
import type { Base, Manifest } from "../runtime/types.js";
import type { ConfigError } from "./freeze.js";
import { freeze } from "./freeze.js";
import { emitCatalogsModule, emitPnpmfileModule } from "./serialize.js";

interface Frozen {
	readonly base: Base;
	readonly manifest: Manifest;
	readonly name: string;
	/** What the bundler is told about the config, once: deprecated settings and what became of them. */
	readonly warnings: readonly string[];
}

const PNPMFILE_SPEC = "rolldown-pnpm-config/virtual/pnpmfile";
const CATALOGS_SPEC = "rolldown-pnpm-config/virtual/catalogs";

/**
 * Internal seam: lets tests inject a freeze spy to assert single-evaluation.
 *
 * @internal
 */
export interface PluginDeps {
	/** Injectable freeze function; defaults to the real Effect implementation. */
	readonly freeze: (config: PluginConfig) => Effect.Effect<Frozen, ConfigError>;
}

/**
 * Internal factory for the rolldown plugin. Accepts an optional DI seam for
 * testing (freeze spy). The Effect freeze runs once (memoized) and is reused
 * across every tsdown pass (JS, dts, declarations, looseFiles).
 *
 * @internal
 */
export function createPnpmConfigPlugin(config: PluginConfig, deps: PluginDeps = { freeze }): Plugin {
	let frozen: Promise<Frozen> | undefined;
	let reported = false;
	const getFrozen = (): Promise<Frozen> =>
		// Patch discovery is rooted at process.cwd(), which under the normal
		// tsdown/rolldown invocation (and turbo, which runs build scripts from the
		// package dir) is the build-config's package directory — matching the
		// `dirname(configFile)` root the `export` CLI uses, so build and export
		// derive the same owned patches. A build invoked from a different cwd would
		// diverge; run the build from the config's package directory.
		// Builds NEVER write: workspace-sourced entries are rewritten only by the
		// `upgrade` CLI (`--yes` applies, `--check` gates); the build reads the
		// config as authored.
		(frozen ??= Effect.runPromise(deps.freeze(withResolvedBuildPatches(config, process.cwd()))));

	// The config is frozen once, so its warnings are told once, whichever pass
	// loads first. They go through the bundler's own warning channel and never
	// fail the build: building is all this plugin does. A consumer's own
	// `failOnWarn` setting makes them fatal, by that consumer's choice.
	const getFrozenAndReport = async (context: { warn(message: string): void }): Promise<Frozen> => {
		const result = await getFrozen();
		if (!reported) {
			reported = true;
			for (const warning of result.warnings) context.warn(warning);
		}
		return result;
	};

	return {
		name: "rolldown-pnpm-config",
		resolveId(source) {
			if (source === PNPMFILE_SPEC || source === CATALOGS_SPEC) {
				return `\0${source}`;
			}
			return null;
		},
		async load(id) {
			if (id === `\0${PNPMFILE_SPEC}`) {
				const { base, manifest, name } = await getFrozenAndReport(this);
				return emitPnpmfileModule(base, manifest, name);
			}
			if (id === `\0${CATALOGS_SPEC}`) {
				const { base } = await getFrozenAndReport(this);
				return emitCatalogsModule((base.catalogs ?? {}) as Record<string, Record<string, string>>);
			}
			return null;
		},
	};
}

/**
 * Rolldown plugin that serves the two virtual pnpm-config modules. Pass a
 * `PluginConfig` object and the plugin handles the rest.
 *
 * @public
 */
export function PnpmConfigPlugin(config: PluginConfig): Plugin {
	return createPnpmConfigPlugin(config);
}
