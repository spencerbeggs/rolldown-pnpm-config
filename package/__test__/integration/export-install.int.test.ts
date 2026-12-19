/**
 * @module-tag int
 */
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NodeFileSystem, NodePath } from "@effect/platform-node";
import { Effect, Layer } from "effect";
import { afterAll, describe, expect, it } from "vitest";
import { runExport } from "../../src/cli/commands/export.js";
import type { PluginConfig } from "../../src/define-plugin.js";
import { createHookWorkspace, writeLocalPackage } from "./utils/hook-workspace.js";

const DEPRECATED = "are deprecated and pnpm 13 will not read them";

const FILE = `packages: []
catalogs:
  default:
    foo: file:./vendor/foo
overrides:
  bar: file:./vendor/bar2
auditLevel: low
updateConfig:
  ignoreDependencies:
    - x
warnUnusedOverrides: true
catalogPrune: true
`;

describe("an exported file under a real pnpm 12.30.1 install", () => {
	let root = "";
	afterAll(() => {
		if (root) rmSync(root, { recursive: true, force: true });
	});

	it("installs without the deprecation warning the file gave before", async () => {
		const config = {
			name: "probe",
			catalogs: {},
			audit: { level: "high" },
			update: { ignoreDeps: ["m"] },
			overrides: { bar: "file:./vendor/bar2" },
			warnUnusedOverrides: false,
			catalogPrune: true,
		} as unknown as PluginConfig;
		const ws = await createHookWorkspace(
			config,
			{ dependencies: { foo: "catalog:", bar: "file:./vendor/bar" } },
			"12.30.1",
		);
		root = ws.root;
		writeLocalPackage(root, "vendor/foo", "foo", "1.0.0");
		writeLocalPackage(root, "vendor/bar", "bar", "1.0.0");
		writeLocalPackage(root, "vendor/bar2", "bar", "2.0.0");
		const workspacePath = join(root, "pnpm-workspace.yaml");
		writeFileSync(workspacePath, FILE);
		const before = ws.install();
		expect(before.output).toContain(DEPRECATED);

		const configFile = join(root, "savvy.build.ts");
		writeFileSync(
			configFile,
			`import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nexport const plugin = PnpmConfigPlugin(${JSON.stringify(config)});\n`,
		);
		await Effect.runPromise(
			runExport({ configFile, workspacePath, preview: false }).pipe(
				Effect.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)),
			),
		);
		expect(readFileSync(workspacePath, "utf8")).toMatch(/^ {2}unused: prune$/m);

		rmSync(join(root, "pnpm-lock.yaml"));
		const after = ws.install();
		expect(after.output).not.toContain(DEPRECATED);
		expect(after.status).toBe(0);
		expect(ws.lockfile()).toMatch(/catalogs:\s+default:\s+foo:\s+specifier: file:\.\/vendor\/foo/);
		expect(ws.lockfile()).toMatch(/overrides:\s+bar: file:\.\/vendor\/bar2/);
	}, 60_000);
});
