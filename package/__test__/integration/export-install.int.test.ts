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

/** Run `export` for `config` into the workspace file at `root`. */
async function exportInto(root: string, config: PluginConfig): Promise<void> {
	const configFile = join(root, "savvy.build.ts");
	writeFileSync(
		configFile,
		`import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nexport const plugin = PnpmConfigPlugin(${JSON.stringify(config)});\n`,
	);
	await Effect.runPromise(
		runExport({ configFile, workspacePath: join(root, "pnpm-workspace.yaml"), preview: false }).pipe(
			Effect.provide(Layer.merge(NodeFileSystem.layer, NodePath.layer)),
		),
	);
}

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

		await exportInto(root, config);
		expect(readFileSync(workspacePath, "utf8")).toMatch(/^ {2}unused: prune$/m);

		rmSync(join(root, "pnpm-lock.yaml"));
		const after = ws.install();
		expect(after.output).not.toContain(DEPRECATED);
		expect(after.status).toBe(0);
		expect(ws.lockfile()).toMatch(/catalogs:\s+default:\s+foo:\s+specifier: file:\.\/vendor\/foo/);
		expect(ws.lockfile()).toMatch(/overrides:\s+bar: file:\.\/vendor\/bar2/);
	}, 60_000);
});

describe("an exported family pin under a real install", () => {
	let root = "";
	afterAll(() => {
		if (root) rmSync(root, { recursive: true, force: true });
	});

	// Needs the network: an override can only pin a registry version.
	it("lets an untyped override in local win", async () => {
		const config = {
			name: "probe",
			catalogs: {
				fam: {
					packages: { "is-number": "6.0.0" },
					families: [{ name: "f", members: ["is-number"], owners: ["own"] }],
				},
			},
			local: { overrides: { strategy: "union", value: { "own>is-number": "7.0.0" } } },
		} as unknown as PluginConfig;
		const ws = await createHookWorkspace(config, { dependencies: { own: "file:./vendor/own" } }, "12.30.1");
		root = ws.root;
		// Only the exported file may decide here, not the hook.
		rmSync(join(root, ".pnpmfile.mjs"));
		writeLocalPackage(root, "vendor/own", "own", "1.0.0", { "is-number": ">=6.0.0" });
		await exportInto(root, config);
		const result = ws.install();
		expect(result.status, result.output).toBe(0);
		expect(ws.lockfile()).toMatch(/is-number@7\.0\.0/);
		expect(ws.lockfile()).not.toMatch(/is-number@6\.0\.0/);
	}, 60_000);
});
