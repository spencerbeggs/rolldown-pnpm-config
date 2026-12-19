import { dirname, join } from "node:path";
import { Fmt } from "@effected/cli-kit";
import { PnpmWorkspaceFile } from "@effected/pnpm";
import type { PnpmMajor } from "@effected/pnpm/settings";
import { Effect, FileSystem, Predicate } from "effect";
import { evaluatePluginConfig } from "./evaluate.js";
import { targetMajor } from "./target-major.js";

/** A statically evaluated plugin config plus the workspace file it targets. @internal */
export interface LoadedConfig {
	/** The evaluated `PnpmConfigPlugin(...)` argument. */
	readonly config: Record<string, unknown>;
	/** The export-time `local` block, when declared as an object. */
	readonly localCfg: Record<string, unknown> | undefined;
	/** The pnpm-workspace.yaml path the caller resolved (see `resolveWorkspacePath`). */
	readonly path: string;
	/** The parsed workspace file, or `{}` when it does not exist yet. */
	readonly parsed: Record<string, unknown>;
	/** The workspace file's raw text, or `""` when it does not exist yet. */
	readonly source: string;
	/** The workspace file, ready to write a new mapping over its text (empty when it does not exist yet). */
	readonly file: PnpmWorkspaceFile;
	/** The pnpm major the `package.json` beside the workspace file pins; 12 without one. */
	readonly major: PnpmMajor;
}

/** The pinned pnpm major; a missing or unreadable `package.json` pins nothing. */
const readTargetMajor = Effect.fn("loadConfig.readTargetMajor")(function* (dir: string) {
	const fs = yield* FileSystem.FileSystem;
	const manifest = yield* fs.readFileString(join(dir, "package.json")).pipe(
		Effect.flatMap((text) => Effect.try((): unknown => JSON.parse(text))),
		Effect.orElseSucceed(() => undefined),
	);
	return targetMajor(manifest);
});

/**
 * The prologue shared by `export` and `preview`: read and statically evaluate
 * the config file (failing on a missing call or non-literal values), and
 * parse the workspace file when present. `mkError` wraps each failure
 * message in the command's own error type.
 *
 * IO goes through the platform `FileSystem`. Only a workspace file that is
 * NOT FOUND reads as absent (`fs.exists` maps `NotFound` to `false`); an
 * existence check that fails for any other reason (EACCES, ENOTDIR, EIO) is a
 * `Cannot read or parse` failure, never a silent "create it fresh".
 *
 * @internal
 */
export function loadConfigAndWorkspace<E>(
	opts: { configFile: string; workspacePath: string },
	mkError: (message: string) => E,
): Effect.Effect<LoadedConfig, E, FileSystem.FileSystem> {
	return Effect.gen(function* () {
		const fs = yield* FileSystem.FileSystem;
		const configSource = yield* fs
			.readFileString(opts.configFile)
			.pipe(Effect.mapError(() => mkError(`Cannot read ${opts.configFile}`)));
		const { config, errors } = evaluatePluginConfig(configSource, opts.configFile);
		if (config === null) {
			return yield* Effect.fail(mkError(`No PnpmConfigPlugin call found in ${opts.configFile}`));
		}
		if (errors.length > 0) {
			return yield* Effect.fail(mkError(`Non-literal config values: ${errors.join("; ")}`));
		}
		const path = opts.workspacePath;
		const cannotRead = (e: unknown) => mkError(`Cannot read or parse ${path}: ${Fmt.errorText(e)}`);
		const present = yield* fs.exists(path).pipe(Effect.mapError(cannotRead));
		const source = present ? yield* fs.readFileString(path).pipe(Effect.mapError(cannotRead)) : "";
		const file = yield* PnpmWorkspaceFile.parse(source).pipe(Effect.mapError(cannotRead));
		const parsed: Record<string, unknown> = { ...file.value };
		const localCfg = Predicate.isObject(config.local) ? config.local : undefined;
		const major = yield* readTargetMajor(dirname(path));
		return { config, localCfg, path, parsed, source, file, major };
	});
}
