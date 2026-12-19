import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PnpmWorkspaceFile } from "@effected/pnpm";
import { Effect, Result } from "effect";
import { runExport } from "../../../src/cli/commands/export.js";

/**
 * A temporary repository pinned to `pnpm` (an exact version in `packageManager`,
 * anything else in `devEngines`; `null` pins nothing), holding a plugin config with the
 * given `fields` (source text after `name`) and a `pnpm-workspace.yaml`.
 * `export` runs the command and returns the file it wrote, parsed.
 */
export function exportFixture(fields: string, workspace: string, pnpm: string | null = "12.30.1") {
	const dir = mkdtempSync(join(tmpdir(), "rpc-modern-"));
	const configFile = join(dir, "savvy.build.ts");
	const workspacePath = join(dir, "pnpm-workspace.yaml");
	writeFileSync(
		configFile,
		`import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nexport const plugin = PnpmConfigPlugin({ name: "@test/cfg", ${fields} });\n`,
	);
	writeFileSync(workspacePath, workspace);
	const pin =
		pnpm === null
			? {}
			: /^\d/.test(pnpm)
				? { packageManager: `pnpm@${pnpm}` }
				: { devEngines: { packageManager: { name: "pnpm", version: pnpm } } };
	writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "consumer", ...pin }));
	const text = () => readFileSync(workspacePath, "utf8");
	return {
		dir,
		configFile,
		workspacePath,
		text,
		export: () =>
			Effect.map(
				runExport({ configFile, workspacePath, preview: false }),
				(): Record<string, unknown> => ({ ...Result.getOrThrow(PnpmWorkspaceFile.parseResult(text())).value }),
			),
	};
}
