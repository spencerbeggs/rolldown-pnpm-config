/**
 * @module-tag int
 */
import {
	chmodSync,
	lstatSync,
	mkdtempSync,
	readFileSync,
	readdirSync,
	realpathSync,
	statSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "@effect/vitest";
import { PnpmWorkspaceFile } from "@effected/pnpm";
import { Effect, Exit, Result } from "effect";
import { runExport } from "../../src/cli/commands/export.js";

const parseWorkspace = (source: string): Record<string, unknown> => ({
	...Result.getOrThrow(PnpmWorkspaceFile.parseResult(source)).value,
});

import { plainText } from "./utils/doc.js";
import { exportFixture } from "./utils/export-fixture.js";
import { provideNodeFs } from "./utils/fs.js";

it.effect("resolves excludeByRepo from the workspace dir's package.json name, not cwd", () =>
	Effect.gen(function* () {
		const dir = mkdtempSync(join(tmpdir(), "rpc-exrepo-"));
		writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "my-mono" }), "utf8");
		const configFile = join(dir, "savvy.build.ts");
		writeFileSync(
			configFile,
			`import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 catalogs: { silk: { packages: { typescript: "^5.9.0" } } },
 publicHoistPattern: { value: ["@types/*", "@x/cli"], excludeByRepo: { "my-mono": ["@x/cli"] } },
});
`,
			"utf8",
		);
		const workspacePath = join(dir, "pnpm-workspace.yaml");
		writeFileSync(workspacePath, "packages:\n  - pkg/*\n", "utf8");
		yield* runExport({ configFile, workspacePath, preview: false });
		const out = parseWorkspace(readFileSync(workspacePath, "utf8")) as Record<string, unknown>;
		// @x/cli dropped for "my-mono"; resolution must come from the temp dir's package.json,
		// NOT the test process cwd (which is the rolldown-pnpm-config repo).
		expect(out.publicHoistPattern).toEqual(["@types/*"]);
	}).pipe(provideNodeFs),
);

it.effect("writes an opted-in exact catalog beside the base catalog, with a family's owner-scoped override", () =>
	Effect.gen(function* () {
		const dir = mkdtempSync(join(tmpdir(), "rpc-exact-"));
		const configFile = join(dir, "savvy.build.ts");
		writeFileSync(
			configFile,
			`import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 catalogs: {
  effected: {
   exact: true,
   packages: { effect: "4.1.3", "@effected/npm": "^0.34.0" },
   families: [{ name: "effect", members: ["effect"], owners: ["@effected/*"] }],
  },
 },
});
`,
			"utf8",
		);
		const workspacePath = join(dir, "pnpm-workspace.yaml");
		writeFileSync(workspacePath, "packages:\n  - pkg/*\n", "utf8");
		yield* runExport({ configFile, workspacePath, preview: false });
		const out = parseWorkspace(readFileSync(workspacePath, "utf8")) as Record<string, unknown>;
		const catalogs = out.catalogs as Record<string, unknown>;
		expect(catalogs.effected).toEqual({ effect: "4.1.3", "@effected/npm": "^0.34.0" });
		expect(catalogs["effected:exact"]).toEqual({ effect: "4.1.3", "@effected/npm": "0.34.0" });
		expect(out.overrides).toEqual({ "@effected/*>effect:prod": "4.1.3" });
	}).pipe(provideNodeFs),
);

const CONFIG = `import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 local: { publicHoistPattern: ["@override/*"] },
 catalogs: { silk: { packages: { typescript: "^5.9.0" } } },
 overrides: { "tar@<6.2.1": ">=6.2.1" },
 publicHoistPattern: ["@types/*"],
 strictDepBuilds: true,
});
`;

function setup(workspaceContent?: string): { dir: string; configFile: string; workspacePath: string } {
	const dir = mkdtempSync(join(tmpdir(), "rpc-export-"));
	const configFile = join(dir, "savvy.build.ts");
	writeFileSync(configFile, CONFIG, "utf8");
	const workspacePath = join(dir, "pnpm-workspace.yaml");
	if (workspaceContent !== undefined) writeFileSync(workspacePath, workspaceContent, "utf8");
	return { dir, configFile, workspacePath };
}

describe("runExport atomic write", () => {
	const BEFORE = "packages:\n  - pkg/*\n";
	// Root ignores permission bits, so a permission refusal cannot be observed there.
	const isRoot = process.getuid?.() === 0;

	it.effect("writes through a symlinked target, keeps the link and its mode, and leaves no temp file", () =>
		Effect.gen(function* () {
			const { dir, configFile, workspacePath } = setup();
			const real = join(dir, "real.yaml");
			writeFileSync(real, BEFORE, "utf8");
			chmodSync(real, 0o640);
			symlinkSync(real, workspacePath);
			yield* runExport({ configFile, workspacePath, preview: false });
			expect(lstatSync(workspacePath).isSymbolicLink()).toBe(true);
			expect(realpathSync(workspacePath)).toBe(realpathSync(real));
			expect(readFileSync(real, "utf8")).toContain("publicHoistPattern");
			expect(statSync(real).mode & 0o777).toBe(0o640);
			expect(readdirSync(dir).filter((name) => name.endsWith(".tmp"))).toEqual([]);
		}).pipe(provideNodeFs),
	);

	it.effect.skipIf(isRoot)("refuses a read-only target and leaves it untouched", () =>
		Effect.gen(function* () {
			const { configFile, workspacePath } = setup(BEFORE);
			chmodSync(workspacePath, 0o444);
			const exit = yield* Effect.exit(runExport({ configFile, workspacePath, preview: false }));
			expect(Exit.isFailure(exit)).toBe(true);
			expect(readFileSync(workspacePath, "utf8")).toBe(BEFORE);
		}).pipe(provideNodeFs),
	);

	it.effect.skipIf(isRoot)("fails in a read-only directory even when the file itself is writable", () =>
		Effect.gen(function* () {
			const { dir, configFile, workspacePath } = setup(BEFORE);
			chmodSync(dir, 0o555);
			const exit = yield* Effect.exit(runExport({ configFile, workspacePath, preview: false }));
			chmodSync(dir, 0o755);
			expect(Exit.isFailure(exit)).toBe(true);
			expect(readFileSync(workspacePath, "utf8")).toBe(BEFORE);
		}).pipe(provideNodeFs),
	);
});

describe("runExport", () => {
	it.effect("overlays managed fields, applies local, preserves unknown, drops config-only", () =>
		Effect.gen(function* () {
			const { configFile, workspacePath } = setup(
				'packages:\n  - pkg/*\ncatalogs:\n  tsdown:\n    tsdown: "^2.0.0"\nautoInstallPeers: true\n',
			);
			const res = yield* runExport({ configFile, workspacePath, preview: false });
			const out = parseWorkspace(readFileSync(workspacePath, "utf8")) as Record<string, unknown>;
			expect(res.written).toBe(true);
			expect(out.packages).toEqual(["pkg/*"]); // preserved
			expect(out.autoInstallPeers).toBe(true); // preserved
			expect(out.publicHoistPattern).toEqual(["@override/*"]); // local override applied
			expect(out.overrides).toEqual({ "tar@<6.2.1": ">=6.2.1" });
			expect((out.catalogs as Record<string, unknown>).silk).toEqual({ typescript: "^5.9.0" }); // plugin catalog
			expect((out.catalogs as Record<string, unknown>).tsdown).toEqual({ tsdown: "^2.0.0" }); // local catalog kept
		}).pipe(provideNodeFs),
	);

	it.effect("keeps a hand-added entry of a union field", () =>
		Effect.gen(function* () {
			const dir = mkdtempSync(join(tmpdir(), "rpc-union-"));
			const configFile = join(dir, "savvy.build.ts");
			writeFileSync(
				configFile,
				`import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 catalogs: { silk: { packages: { typescript: "^5.9.0" } } },
 minimumReleaseAgeExclude: ["managed-pkg"],
});
`,
				"utf8",
			);
			const workspacePath = join(dir, "pnpm-workspace.yaml");
			writeFileSync(workspacePath, "packages:\n  - pkg/*\nminimumReleaseAgeExclude:\n  - hand-added\n", "utf8");
			yield* runExport({ configFile, workspacePath, preview: false });
			const out = parseWorkspace(readFileSync(workspacePath, "utf8")) as Record<string, unknown>;
			// the writer sorts list entries, so assert membership, not order
			expect([...(out.minimumReleaseAgeExclude as string[])].sort()).toEqual(["hand-added", "managed-pkg"]);
		}).pipe(provideNodeFs),
	);

	it.effect("keeps a hand-added entry of a map field (#355)", () =>
		Effect.gen(function* () {
			const dir = mkdtempSync(join(tmpdir(), "rpc-map-"));
			const configFile = join(dir, "savvy.build.ts");
			writeFileSync(
				configFile,
				`import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 catalogs: { silk: { packages: { typescript: "^5.9.0" } } },
 allowedDeprecatedVersions: { managed: "1" },
});
`,
				"utf8",
			);
			const workspacePath = join(dir, "pnpm-workspace.yaml");
			writeFileSync(workspacePath, "packages:\n  - pkg/*\nallowedDeprecatedVersions:\n  hand: '2'\n", "utf8");
			const preview = yield* runExport({ configFile, workspacePath, preview: true, full: true });
			const diff = plainText(preview.diff);
			expect(diff).toContain("hand");
			expect(diff).not.toMatch(/^- .*hand/m);
			yield* runExport({ configFile, workspacePath, preview: false });
			const out = parseWorkspace(readFileSync(workspacePath, "utf8"));
			expect(out.allowedDeprecatedVersions).toEqual({ managed: "1", hand: "2" });
		}).pipe(provideNodeFs),
	);

	it.effect("exports a managed bump of a map key the file already holds (Ruling 17)", () =>
		Effect.gen(function* () {
			const dir = mkdtempSync(join(tmpdir(), "rpc-map-bump-"));
			const configFile = join(dir, "savvy.build.ts");
			writeFileSync(
				configFile,
				`import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 catalogs: { silk: { packages: { typescript: "^5.9.0" } } },
 configDependencies: { "@acme/pnpm-config": "2.0.0" },
});
`,
				"utf8",
			);
			const workspacePath = join(dir, "pnpm-workspace.yaml");
			writeFileSync(
				workspacePath,
				"packages:\n  - pkg/*\nconfigDependencies:\n  '@acme/pnpm-config': 1.0.0\n  '@other/cfg': 3.0.0\n",
				"utf8",
			);
			yield* runExport({ configFile, workspacePath, preview: false });
			const out = parseWorkspace(readFileSync(workspacePath, "utf8"));
			expect(out.configDependencies).toEqual({ "@acme/pnpm-config": "2.0.0", "@other/cfg": "3.0.0" });
		}).pipe(provideNodeFs),
	);

	it.effect("never writes local.localPatchesDir into pnpm-workspace.yaml (#354)", () =>
		Effect.gen(function* () {
			const dir = mkdtempSync(join(tmpdir(), "rpc-local-only-"));
			const configFile = join(dir, "savvy.build.ts");
			writeFileSync(
				configFile,
				`import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 local: { localPatchesDir: "patches-src", publicHoistPattern: ["@local/*"] },
 catalogs: { silk: { packages: { typescript: "^5.9.0" } } },
});
`,
				"utf8",
			);
			const workspacePath = join(dir, "pnpm-workspace.yaml");
			writeFileSync(workspacePath, "packages:\n  - pkg/*\n", "utf8");
			const preview = yield* runExport({ configFile, workspacePath, preview: true });
			expect(preview.rendered).not.toContain("localPatchesDir");
			expect(plainText(preview.diff)).not.toContain("localPatchesDir");
			yield* runExport({ configFile, workspacePath, preview: false });
			const out = parseWorkspace(readFileSync(workspacePath, "utf8"));
			expect("localPatchesDir" in out).toBe(false);
			expect(out.publicHoistPattern).toEqual(["@local/*"]); // a real setting still applies
		}).pipe(provideNodeFs),
	);

	it.effect("creates a fresh file when none exists", () =>
		Effect.gen(function* () {
			const { configFile, workspacePath } = setup();
			const res = yield* runExport({ configFile, workspacePath, preview: false });
			expect(res.written).toBe(true);
			const out = parseWorkspace(readFileSync(workspacePath, "utf8")) as Record<string, unknown>;
			expect((out.catalogs as Record<string, unknown>).silk).toEqual({ typescript: "^5.9.0" });
		}).pipe(provideNodeFs),
	);

	it.effect("--dry-run writes nothing", () =>
		Effect.gen(function* () {
			const { configFile, workspacePath } = setup("packages:\n  - pkg/*\n");
			const before = readFileSync(workspacePath, "utf8");
			const res = yield* runExport({ configFile, workspacePath, preview: true });
			expect(res.written).toBe(false);
			expect(res.rendered).toContain("publicHoistPattern");
			expect(readFileSync(workspacePath, "utf8")).toBe(before);
		}).pipe(provideNodeFs),
	);

	it.effect("fails cleanly on a malformed existing pnpm-workspace.yaml", () =>
		Effect.gen(function* () {
			// Tab character mixed with spaces causes a yaml parse error
			const { configFile, workspacePath } = setup("foo:\n  - a\n\t- b\n");
			const exit = yield* Effect.exit(runExport({ configFile, workspacePath, preview: false }));
			expect(Exit.isFailure(exit)).toBe(true);
		}).pipe(provideNodeFs),
	);

	it.effect("--dry-run returns a styled diff with added/unmanaged lines", () =>
		Effect.gen(function* () {
			const { configFile, workspacePath } = setup("packages:\n  - pkg/*\n");
			const res = yield* runExport({ configFile, workspacePath, preview: true, full: true });
			expect(res.written).toBe(false);
			expect(res.diff._tag).toBe("Lines");
			const text = plainText(res.diff);
			// publicHoistPattern comes from local override -> tagged local
			expect(text).toContain("(local)");
			// packages is unmanaged -> tagged unmanaged
			expect(text).toContain("packages");
			expect(text).toContain("(unmanaged)");
		}).pipe(provideNodeFs),
	);

	it.effect("preserves a file: override from the existing workspace on write", () =>
		Effect.gen(function* () {
			const { configFile, workspacePath } = setup(
				'overrides:\n  "rolldown-pnpm-config": "file:/abs/pkg"\n  lodash: "^4.0.0"\npackages:\n  - pkg/*\n',
			);
			const res = yield* runExport({ configFile, workspacePath, preview: false });
			expect(res.written).toBe(true);
			const out = parseWorkspace(readFileSync(workspacePath, "utf8")) as Record<string, unknown>;
			const overrides = out.overrides as Record<string, string>;
			// the local file: link survives the managed-overrides overlay
			expect(overrides["rolldown-pnpm-config"]).toBe("file:/abs/pkg");
			// a managed override is still present
			expect(overrides["tar@<6.2.1"]).toBe(">=6.2.1");
			// a non-protocol pre-existing override is NOT preserved (managed overrides replace)
			expect("lodash" in overrides).toBe(false);
		}).pipe(provideNodeFs),
	);

	it.effect("writes as edits in the file's own style, keeping comments and unchanged lines (#280)", () =>
		Effect.gen(function* () {
			const source = [
				"# hand-maintained",
				"packages:",
				'  - "pkg/*"',
				"catalogs:",
				"  silk:",
				'    "typescript": "^5.8.0" # bumped by export',
				"",
			].join("\n");
			const { configFile, workspacePath } = setup(source);
			yield* runExport({ configFile, workspacePath, preview: false });
			const out = readFileSync(workspacePath, "utf8");
			// Untouched lines keep their bytes; the changed scalar keeps its quotes and comment.
			expect(out.startsWith('# hand-maintained\npackages:\n  - "pkg/*"\ncatalogs:\n  silk:\n')).toBe(true);
			expect(out).toContain('    "typescript": "^5.9.0" # bumped by export\n');
			// Inserted sequences follow the file: indented under their key, double-quoted.
			expect(out).toContain('publicHoistPattern:\n  - "@override/*"\n');
			// A second export over its own output is byte-identical.
			yield* runExport({ configFile, workspacePath, preview: false });
			expect(readFileSync(workspacePath, "utf8")).toBe(out);
		}).pipe(provideNodeFs),
	);
});

describe("runExport default catalog spelling", () => {
	const DEFAULT_CONFIG = `import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 catalogs: { default: { packages: { typescript: "^5.9.0" } }, silk: { packages: { tsdown: "^1.0.0" } } },
 catalogMode: "strict",
});
`;
	const exportOver = (workspace: string) =>
		Effect.gen(function* () {
			const dir = mkdtempSync(join(tmpdir(), "rpc-default-"));
			const configFile = join(dir, "savvy.build.ts");
			writeFileSync(configFile, DEFAULT_CONFIG, "utf8");
			const workspacePath = join(dir, "pnpm-workspace.yaml");
			writeFileSync(workspacePath, workspace, "utf8");
			yield* runExport({ configFile, workspacePath, preview: false });
			return parseWorkspace(readFileSync(workspacePath, "utf8"));
		});
	const defaultOf = (out: Record<string, unknown>) => (out.catalogs as Record<string, unknown> | undefined)?.default;

	it.effect("keeps a flat catalog file flat", () =>
		Effect.gen(function* () {
			const out = yield* exportOver('packages:\n  - pkg/*\ncatalog:\n  typescript: "^5.0.0"\n');
			expect(out.catalog).toEqual({ typescript: "^5.9.0" });
			expect(defaultOf(out)).toBeUndefined();
			expect(out.catalogMode).toBe("strict");
			expect((out.catalogs as Record<string, unknown>).silk).toEqual({ tsdown: "^1.0.0" });
		}).pipe(provideNodeFs),
	);

	it.effect("keeps a nested catalog file nested", () =>
		Effect.gen(function* () {
			const out = yield* exportOver(
				'packages:\n  - pkg/*\ncatalog:\n  mode: prefer\n  entries:\n    typescript: "^5.0.0"\n',
			);
			expect(out.catalog).toEqual({ mode: "strict", entries: { typescript: "^5.9.0" } });
			expect(defaultOf(out)).toBeUndefined();
			expect("catalogMode" in out).toBe(false);
		}).pipe(provideNodeFs),
	);

	it.effect("keeps a catalogs.default file under catalogs.default", () =>
		Effect.gen(function* () {
			const out = yield* exportOver('packages:\n  - pkg/*\ncatalogs:\n  default:\n    typescript: "^5.0.0"\n');
			expect(defaultOf(out)).toEqual({ typescript: "^5.9.0" });
			expect("catalog" in out).toBe(false);
		}).pipe(provideNodeFs),
	);

	for (const [form, workspace, read] of [
		[
			"flat catalog",
			'packages:\n  - pkg/*\ncatalog:\n  typescript: "^5.0.0"\n  lodash: "^4"\n',
			(out: Record<string, unknown>) => out.catalog,
		],
		[
			"nested catalog",
			'packages:\n  - pkg/*\ncatalog:\n  entries:\n    typescript: "^5.0.0"\n    lodash: "^4"\n',
			(out: Record<string, unknown>) => (out.catalog as Record<string, unknown>).entries,
		],
		[
			"catalogs.default",
			'packages:\n  - pkg/*\ncatalogs:\n  default:\n    typescript: "^5.0.0"\n    lodash: "^4"\n',
			(out: Record<string, unknown>) => defaultOf(out),
		],
	] as const) {
		it.effect(`keeps a hand-added default-catalog entry (${form})`, () =>
			Effect.gen(function* () {
				const out = yield* exportOver(workspace);
				expect(read(out)).toEqual({ typescript: "^5.9.0", lodash: "^4" });
				expect(["catalog" in out, defaultOf(out) !== undefined].filter(Boolean)).toHaveLength(1);
			}).pipe(provideNodeFs),
		);
	}

	it.effect("writes nested overrides back nested, keeping file: rules", () =>
		Effect.gen(function* () {
			const out = yield* exportOver(
				'packages:\n  - pkg/*\noverrides:\n  unused: ignore\n  rules:\n    foo: "file:./foo"\n',
			);
			expect(out.overrides).toEqual({ unused: "ignore", rules: { foo: "file:./foo" } });
		}).pipe(provideNodeFs),
	);

	it.effect("fails typed on a file that sets catalog and catalogs.default", () =>
		Effect.gen(function* () {
			const error = yield* Effect.flip(
				exportOver('packages:\n  - pkg/*\ncatalog:\n  a: "1"\ncatalogs:\n  default:\n    a: "2"\n'),
			);
			expect(error._tag).toBe("ExportError");
			expect(error.message).toMatch(/^pnpm-workspace\.yaml: catalog and catalogs\.default/);
		}).pipe(provideNodeFs),
	);
});

it.effect("returns the deprecation warnings the config earns, and none for a current one", () =>
	Effect.gen(function* () {
		const dir = mkdtempSync(join(tmpdir(), "rpc-export-dep-"));
		const workspacePath = join(dir, "pnpm-workspace.yaml");
		writeFileSync(workspacePath, "packages:\n  - pkg/*\n", "utf8");
		const configFile = join(dir, "savvy.build.ts");
		writeFileSync(
			configFile,
			`import { PnpmConfigPlugin } from "rolldown-pnpm-config";
export const plugin = PnpmConfigPlugin({
 name: "@test/cfg",
 catalogs: { silk: { packages: { typescript: "^5.9.0" } } },
 auditLevel: "high",
 ignoredOptionalDependencies: ["fsevents"],
});
`,
			"utf8",
		);
		const deprecated = yield* runExport({ configFile, workspacePath, preview: true });
		expect(deprecated.warnings).toHaveLength(2);
		expect(deprecated.warnings[0]).toContain("`auditLevel` is deprecated in pnpm 12");
		expect(deprecated.warnings[1]).toContain("`ignoredOptionalDependencies` is deprecated in pnpm 12");
		const { configFile: current } = setup();
		expect((yield* runExport({ configFile: current, workspacePath, preview: true })).warnings).toEqual([]);
	}).pipe(provideNodeFs),
);

describe("runExport writes the spelling the pinned pnpm reads", () => {
	const CATALOGS = 'catalogs: { x: { packages: { c: "1" } } },';

	it.effect("ends with only audit when the file holds auditLevel, the managed level winning", () =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} audit: { level: "high" }`, "auditLevel: low\n");
			expect(yield* t.export()).toEqual({ audit: { level: "high" }, catalogs: { x: { c: "1" } } });
		}).pipe(provideNodeFs),
	);

	it.effect("still writes peerDependencyRules", () =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} peerDependencyRules: { allowAny: ["react"] }`, "packages: []\n");
			expect((yield* t.export()).peerDependencyRules).toEqual({ allowAny: ["react"] });
		}).pipe(provideNodeFs),
	);

	const FLAT_FILE = 'catalogs:\n  default:\n    a: "1"\n';
	const PRUNE_AND_WARN = 'cleanupUnusedCatalogs: true, overrides: { o: "1" }, warnUnusedOverrides: false';
	const FLAT = {
		catalogs: { default: { a: "1" }, x: { c: "1" } },
		catalogPrune: true,
		overrides: { o: "1" },
		warnUnusedOverrides: false,
	};
	const NESTED = {
		catalog: { entries: { a: "1" }, unused: "prune" },
		catalogs: { x: { c: "1" } },
		overrides: { rules: { o: "1" }, unused: "ignore" },
	};

	it.effect.each([
		["12.0.0", FLAT],
		["12.23.0", FLAT],
		[">=12.23 <13", FLAT],
		["^13 || ^12", FLAT],
		[null, FLAT],
		["latest", FLAT],
		["12.24.0", NESTED],
		["^12.24.1", NESTED],
		["v12.30.1", NESTED],
	] as const)("writes the nested forms only for a minimum of 12.24 (pnpm %s)", ([pnpm, expected]) =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} ${PRUNE_AND_WARN}`, FLAT_FILE, pnpm);
			expect(yield* t.export()).toEqual(expected);
			const text = t.text();
			yield* t.export();
			expect(t.text()).toBe(text);
		}).pipe(provideNodeFs),
	);

	it.effect("without a pin, nests only the setting the file already nests", () =>
		Effect.gen(function* () {
			const overridden = exportFixture(
				`${CATALOGS} ${PRUNE_AND_WARN}`,
				`${FLAT_FILE}overrides:\n  rules:\n    o: "0"\n`,
				null,
			);
			const { overrides: _, warnUnusedOverrides: __, ...flat } = FLAT;
			expect(yield* overridden.export()).toEqual({ ...flat, overrides: NESTED.overrides });

			const catalogued = exportFixture(`${CATALOGS} ${PRUNE_AND_WARN}`, 'catalog:\n  entries:\n    a: "1"\n', null);
			expect(yield* catalogued.export()).toEqual({
				catalog: NESTED.catalog,
				catalogs: NESTED.catalogs,
				overrides: FLAT.overrides,
				warnUnusedOverrides: false,
			});
		}).pipe(provideNodeFs),
	);

	it.effect("without a pin, still moves audit, update and sideEffectsCache", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} auditLevel: "high", updateConfig: { ignoreDependencies: ["m"] }, sideEffectsCacheReadonly: true`,
				"packages: []\nauditLevel: low\n",
				null,
			);
			expect(yield* t.export()).toEqual({
				packages: [],
				catalogs: { x: { c: "1" } },
				audit: { level: "high" },
				update: { ignoreDeps: ["m"] },
				sideEffectsCache: { read: true, write: false },
			});
		}).pipe(provideNodeFs),
	);

	it.effect("leaves no former name beside a flat catalogPrune", () =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} catalogPrune: true`, "cleanupUnusedCatalogs: false\n", "12.23.0");
			const out = yield* t.export();
			expect(out).toEqual({ catalogs: { x: { c: "1" } }, catalogPrune: true });
		}).pipe(provideNodeFs),
	);

	it.effect("keeps a pnpm 13 catalog's own packages and unused", () =>
		Effect.gen(function* () {
			const t = exportFixture(CATALOGS, 'catalogs:\n  x:\n    entries:\n      b: "1"\n    unused: prune\n', "13.0.0");
			expect((yield* t.export()).catalogs).toEqual({ x: { entries: { b: "1", c: "1" }, unused: "prune" } });
		}).pipe(provideNodeFs),
	);

	it.effect("applies a managed prune policy over a nested default catalog and the named ones on 13", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} catalogPrune: true`,
				'catalog:\n  entries:\n    a: "1"\n  unused: ignore\ncatalogs:\n  x:\n    entries:\n      b: "1"\n    unused: ignore\n  y:\n    d: "1"\n',
				"13.0.0",
			);
			const out = yield* t.export();
			expect(out).toEqual({
				catalog: { entries: { a: "1" }, unused: "prune" },
				catalogs: {
					x: { entries: { b: "1", c: "1" }, unused: "prune" },
					y: { entries: { d: "1" }, unused: "prune" },
				},
			});
		}).pipe(provideNodeFs),
	);

	it.effect.each([
		["catalogPrune", "catalogPrune: true", "catalogPrune: false"],
		["cleanupUnusedCatalogs", "cleanupUnusedCatalogs: true", "cleanupUnusedCatalogs: false"],
		["local.catalogPrune", "catalogPrune: true", "catalogPrune: true, local: { catalogPrune: false }"],
	])("turns pruning off again in every catalog on 13 (%s)", ([, on, off]) =>
		Effect.gen(function* () {
			const file = 'catalogs:\n  default:\n    a: "1"\n  x:\n    b: "1"\n  y:\n    d: "1"\n';
			const first = exportFixture(`${CATALOGS} ${on}`, file, "13.0.0");
			const policies = (out: Record<string, unknown>) =>
				Object.entries(out.catalogs as Record<string, { unused?: string }>).map(([name, c]) => [name, c.unused]);
			expect(policies(yield* first.export())).toEqual([
				["default", "prune"],
				["x", "prune"],
				["y", "prune"],
			]);
			const second = exportFixture(`${CATALOGS} ${off}`, first.text(), "13.0.0");
			expect(policies(yield* second.export())).toEqual([
				["default", "ignore"],
				["x", "ignore"],
				["y", "ignore"],
			]);
		}).pipe(provideNodeFs),
	);

	it.effect("keeps each catalog's own unused on 13 when nothing sets the policy", () =>
		Effect.gen(function* () {
			const file =
				'catalogs:\n  x:\n    entries:\n      c: "1"\n    unused: prune\n  y:\n    entries:\n      d: "1"\n    unused: ignore\n';
			const t = exportFixture(CATALOGS, file, "13.0.0");
			expect(yield* t.export()).toEqual(parseWorkspace(file));
		}).pipe(provideNodeFs),
	);

	it.effect("applies the managed policy to a nested catalogs.default on 12 at once", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} catalogPrune: false`,
				'catalogs:\n  default:\n    entries:\n      a: "1"\n    unused: prune\n',
			);
			const first = yield* t.export();
			expect(first.catalog).toEqual({ entries: { a: "1" }, unused: "ignore" });
			expect(yield* t.export()).toEqual(first);
		}).pipe(provideNodeFs),
	);

	it.effect("writes no local setting the plugin does not manage, in either spelling", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} local: { nodePackageMapType: "loose", enableGlobalVirtualStore: true }`,
				"packages: []\n",
			);
			expect(Object.keys(yield* t.export()).sort()).toEqual(["catalogs", "packages"]);
		}).pipe(provideNodeFs),
	);

	it.effect("keeps the file's overrides when local only names protocols to preserve", () =>
		Effect.gen(function* () {
			const file = 'overrides:\n  a: file:./a\n  b: "1"\n';
			const t = exportFixture(`${CATALOGS} local: { overrides: { preserve: ["file"] } }`, file);
			expect((yield* t.export()).overrides).toEqual({ a: "file:./a", b: "1" });
		}).pipe(provideNodeFs),
	);

	it.effect("does not empty the file's overrides for a local difference with nothing managed", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} local: { overrides: { strategy: "difference", value: { z: "1" } } }`,
				'overrides:\n  b: "1"\n',
			);
			expect((yield* t.export()).overrides).toEqual({ b: "1" });
		}).pipe(provideNodeFs),
	);

	it.effect("applies a managed cleanupUnusedCatalogs over the file's catalog.unused", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} cleanupUnusedCatalogs: true`,
				'catalog:\n  entries:\n    a: "1"\n  unused: ignore\n',
			);
			expect((yield* t.export()).catalog).toEqual({ entries: { a: "1" }, unused: "prune" });
		}).pipe(provideNodeFs),
	);

	it.effect("adds the file's updateConfig.ignoreDependencies to a managed ignore list", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} update: { ignoreDeps: ["m"] }`,
				"updateConfig:\n  ignoreDependencies:\n    - x\n",
			);
			const out = yield* t.export();
			expect(out.update).toEqual({ ignoreDeps: ["x", "m"] });
			expect("updateConfig" in out).toBe(false);
		}).pipe(provideNodeFs),
	);

	it.effect("leaves a file setting the kit converts only in part as it was", () =>
		Effect.gen(function* () {
			const t = exportFixture(
				`${CATALOGS} audit: { ignore: ["GHSA-m"] }`,
				"auditConfig:\n  ignoreGhsas:\n    - GHSA-f\n  ignoreCves:\n    - CVE-1\n",
			);
			const out = yield* t.export();
			expect(out.auditConfig).toEqual({ ignoreGhsas: ["GHSA-f"], ignoreCves: ["CVE-1"] });
			expect(out.audit).toEqual({ ignore: ["GHSA-f", "GHSA-m"] });
		}).pipe(provideNodeFs),
	);

	it.effect("leaves a group the plugin does not manage in the file's spelling", () =>
		Effect.gen(function* () {
			const file = 'auditLevel: low\noverrides:\n  a: file:./a\n  b: "1"\nwarnUnusedOverrides: false\n';
			const t = exportFixture(CATALOGS, file);
			expect(yield* t.export()).toMatchObject(parseWorkspace(file));
		}).pipe(provideNodeFs),
	);

	it.effect.each([
		["12.30.1", "packages: []\n"],
		["13.0.0", "packages: []\n"],
		["12.30.1", 'catalog:\n  entries:\n    a: "1"\noverrides:\n  rules:\n    o: "2"\n'],
		["13.0.0", 'catalog:\n  entries:\n    a: "1"\noverrides:\n  rules:\n    o: "2"\n'],
		["12.30.1", 'catalog:\n  a: "1"\nauditLevel: low\nupdateConfig:\n  ignoreDependencies: [x]\n'],
		["12.30.1", 'catalogs:\n  default:\n    entries:\n      a: "1"\n    unused: ignore\n'],
		["13.0.0", 'catalogs:\n  default:\n    a: "1"\n  y:\n    d: "1"\nsideEffectsCacheReadonly: true\n'],
	])("changes nothing on a second export (pnpm %s, file %j)", ([pnpm, file]) =>
		Effect.gen(function* () {
			const t = exportFixture(
				`catalogs: { default: { packages: { a: "2" } }, x: { packages: { c: "1" } } },
 catalogMode: "strict", catalogPrune: true, overrides: { o: "1" }, warnUnusedOverrides: false,
 auditLevel: "high", updateConfig: { ignoreDependencies: ["m"] }, sideEffectsCache: false`,
				file,
				pnpm,
			);
			const first = yield* t.export();
			const text = t.text();
			for (const old of [
				"catalogPrune",
				"warnUnusedOverrides",
				"auditLevel",
				"updateConfig",
				"sideEffectsCacheReadonly",
			])
				expect(first).not.toHaveProperty(old);
			yield* t.export();
			expect(t.text()).toBe(text);
		}).pipe(provideNodeFs),
	);

	it.effect.each([
		["auditLevel over a managed level", 'auditLevel: "high"', 'auditLevel: "low"', { audit: { level: "low" } }],
		[
			"auditLevel beside a managed ignore list",
			'audit: { level: "high", ignore: ["GHSA-m"] }',
			'auditLevel: "low"',
			{ audit: { level: "low", ignore: ["GHSA-m"] } },
		],
		[
			"a union directive on auditLevel",
			'auditLevel: "high"',
			'auditLevel: { strategy: "union", value: "low" }',
			{ audit: { level: "low" } },
		],
		[
			"a union directive on auditConfig",
			'auditLevel: "high"',
			'auditConfig: { strategy: "union", value: { ignoreGhsas: ["GHSA-l"] } }',
			{ audit: { level: "high", ignore: ["GHSA-l"] } },
		],
		[
			"a difference directive on updateConfig",
			'update: { ignoreDeps: ["m"] }',
			'updateConfig: { strategy: "difference", value: ["ignoreDependencies"] }',
			{ update: {} },
		],
		[
			"a rewrite directive on auditConfig",
			'audit: { ignore: ["GHSA-m"] }',
			'auditConfig: { strategy: "rewrite" }',
			{ audit: { ignore: ["GHSA-m"], level: "low" } },
			"audit:\n  level: low\n  ignore:\n    - GHSA-f\n",
		],
		[
			"sideEffectsCacheReadonly: false over a managed true",
			"sideEffectsCacheReadonly: true",
			"sideEffectsCacheReadonly: false",
			{ sideEffectsCache: { read: true } },
		],
		[
			"cleanupUnusedCatalogs over a managed catalogPrune",
			"catalogPrune: true",
			"cleanupUnusedCatalogs: false",
			{ catalog: { entries: {}, unused: "ignore" } },
		],
		[
			"null as unset",
			'auditLevel: "high"',
			"auditLevel: null, cleanupUnusedCatalogs: null",
			{ audit: { level: "high" } },
		],
		[
			"a directive holding null as unset",
			'audit: { ignore: ["GHSA-m"] }',
			"auditConfig: { value: null }",
			{ audit: { ignore: ["GHSA-m"] } },
		],
		[
			"a difference directive on auditConfig",
			'audit: { level: "high", ignore: ["GHSA-m"] }',
			'auditConfig: { strategy: "difference", value: { ignoreGhsas: [] } }',
			{ audit: { level: "high" } },
			"audit:\n  ignore:\n    - GHSA-f\n",
		],
		[
			"two old spellings of one section",
			'audit: { level: "high" }',
			'auditLevel: "low", auditConfig: { ignoreGhsas: ["GHSA-l"] }',
			{ audit: { level: "low", ignore: ["GHSA-l"] } },
		],
		[
			"a value for updateConfig, replacing the managed section",
			'update: { ignoreDeps: ["m"] }',
			'updateConfig: { ignoreDependencies: ["l"] }',
			{ update: { ignoreDeps: ["l"] } },
		],
		[
			"an old spelling beside the new one",
			'audit: { level: "high" }',
			'audit: { level: "low" }, auditConfig: { ignoreGhsas: ["GHSA-l"] }',
			{ audit: { level: "low", ignore: ["GHSA-l"] } },
		],
	] as ReadonlyArray<[string, string, string, Record<string, unknown>, string?]>)(
		"applies local: %s",
		([, managed, local, expected, file]) =>
			Effect.gen(function* () {
				const t = exportFixture(`${CATALOGS} ${managed}, local: { ${local} }`, file ?? "packages: []\n");
				const { catalogs: _, packages: __, ...out } = yield* t.export();
				expect(out).toEqual(expected);
			}).pipe(provideNodeFs),
	);

	it.effect("refuses local setting one section key in both spellings", () =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} local: { auditLevel: "low", audit: { level: "high" } }`, "packages: []\n");
			const error = yield* Effect.flip(t.export());
			expect(error._tag).toBe("ExportError");
			expect(error.message).toMatch(/^local: `auditLevel` and `audit`/);
		}).pipe(provideNodeFs),
	);
});

describe("runExport keeps the file's comments when a setting moves", () => {
	const CATALOGS = 'catalogs: { x: { packages: { c: "1" } } },';
	const HEAD = [
		"# top comment",
		"packages:",
		'  - "pkg/*" # after a value',
		"# above an unmanaged setting",
		"nodeLinker: hoisted",
	];
	const TAIL = "# last comment";
	const file = (...body: string[]) => [...HEAD, ...body, TAIL, ""].join("\n");
	const count = (text: string, comment: string) => text.split("\n").filter((l) => l.endsWith(comment)).length;
	const topKeys = (text: string) => Object.keys(parseWorkspace(text));

	const at = (value: unknown, path: string): unknown =>
		path.split(".").reduce<unknown>((node, key) => (node as Record<string, unknown> | undefined)?.[key], value);
	const list = (...items: string[]) => [
		"    # above first",
		`    - ${items[0]} # after first`,
		"    # above second",
		`    - ${items[1]}`,
	];

	it.effect.each([
		{
			name: "flat overrides moved under rules, on 12",
			pnpm: "12.30.1",
			managed: "warnUnusedOverrides: false",
			source: file("overrides:", "  # above a", '  a: "1" # after a', "  # above b", '  b: "2"'),
			comments: ["# above a", "# after a", "# above b"],
			moved: { path: "overrides.rules", value: { a: "1", b: "2" } },
		},
		{
			name: "flat catalog moved under entries, on 12",
			pnpm: "12.30.1",
			managed: "catalogPrune: true",
			source: file("catalog:", "  # above a", '  a: "1" # after a', "  # above b", '  b: "2"'),
			comments: ["# above a", "# after a", "# above b"],
			moved: { path: "catalog.entries", value: { a: "1", b: "2" } },
		},
		{
			name: "catalogs.default moved to catalog.entries beside a named catalog, on 12",
			pnpm: "12.30.1",
			managed: "catalogPrune: true",
			source: file(
				"catalogs:",
				"  default:",
				"    # above a",
				'    a: "1" # after a',
				"    # above b",
				'    b: "2"',
				"  y:",
				"    # above d",
				'    d: "1" # after d',
			),
			comments: ["# above a", "# after a", "# above b", "# above d", "# after d"],
			moved: { path: "catalog.entries", value: { a: "1", b: "2" } },
		},
		{
			name: "flat catalogs.y moved under entries, on 13",
			pnpm: "13.0.0",
			managed: "catalogPrune: true",
			source: file("catalogs:", "  y:", "    # above d", '    d: "1" # after d', "    # above e", '    e: "2"'),
			comments: ["# above d", "# after d", "# above e"],
			moved: { path: "catalogs.y.entries", value: { d: "1", e: "2" } },
		},
		{
			name: "updateConfig.ignoreDependencies moved to update.ignoreDeps with an item added, on 12",
			pnpm: "12.30.1",
			managed: 'updateConfig: { ignoreDependencies: ["m"] }',
			source: file("updateConfig:", "  ignoreDependencies:", ...list("x", "y")),
			comments: ["# above first", "# after first", "# above second"],
			// The kit writes an added item last.
			moved: { path: "update.ignoreDeps", value: ["x", "y", "m"] },
			gone: "updateConfig",
		},
		{
			name: "auditConfig.ignoreGhsas moved to audit.ignore with an item added, on 12",
			pnpm: "12.30.1",
			managed: 'auditConfig: { ignoreGhsas: ["GHSA-m"] }',
			source: file("auditConfig:", "  ignoreGhsas:", ...list("GHSA-x", "GHSA-y")),
			comments: ["# above first", "# after first", "# above second"],
			moved: { path: "audit.ignore", value: ["GHSA-x", "GHSA-y", "GHSA-m"] },
			gone: "auditConfig",
		},
	] as ReadonlyArray<{
		name: string;
		pnpm: string;
		managed: string;
		source: string;
		comments: string[];
		moved: { path: string; value: unknown };
		gone?: string;
	}>)("keeps every comment once and the key order: $name", ({ pnpm, managed, source, comments, moved, gone }) =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} ${managed}`, source, pnpm);
			const out = yield* t.export();
			const first = t.text();
			expect(at(out, moved.path)).toEqual(moved.value);
			if (gone !== undefined) expect(out).not.toHaveProperty(gone);
			for (const comment of [
				...comments,
				...HEAD.filter((l) => l.includes("#")).map((l) => l.slice(l.indexOf("#"))),
				TAIL,
			])
				expect(count(first, comment), comment).toBe(1);
			// The keys the file had and still has keep their order.
			const kept = topKeys(source).filter((key) => key !== gone);
			expect(topKeys(first).filter((key) => kept.includes(key))).toEqual(kept);
			yield* t.export();
			expect(t.text()).toBe(first);
		}).pipe(provideNodeFs),
	);

	it.effect("drops only the comment on a scalar that moves (auditLevel to audit.level)", () =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} auditLevel: "high"`, file("auditLevel: high # ci"));
			yield* t.export();
			const first = t.text();
			expect(first).not.toContain("# ci");
			for (const comment of ["# top comment", "# after a value", "# above an unmanaged setting", TAIL])
				expect(count(first, comment), comment).toBe(1);
			expect(parseWorkspace(first).audit).toEqual({ level: "high" });
			yield* t.export();
			expect(t.text()).toBe(first);
		}).pipe(provideNodeFs),
	);
});

// #422: with nothing managed, a local.overrides directive acts on the file's own map.
describe("runExport local.overrides with no managed overrides", () => {
	const CATALOGS = 'catalogs: { x: { packages: { c: "1" } } },';
	const FILE = "overrides:\n  a: 1.0.0\n  b: 2.0.0\n";
	const LINKED = `${FILE}  c: file:../c\n`;
	const UNION = '{ strategy: "union", value: { d: "4.0.0" } }';
	const DIFFERENCE = '{ strategy: "difference", value: ["a"] }';
	const own = { a: "1.0.0", b: "2.0.0" };
	const link = { c: "file:../c" };

	it.effect.each([
		{ name: "union", local: UNION, file: FILE, expected: { ...own, d: "4.0.0" } },
		{ name: "union beside a link", local: UNION, file: LINKED, expected: { ...own, ...link, d: "4.0.0" } },
		{ name: "merge", local: UNION.replace("union", "merge"), file: FILE, expected: { ...own, d: "4.0.0" } },
		{ name: "difference beside a link", local: DIFFERENCE, file: LINKED, expected: { b: "2.0.0", ...link } },
		{ name: "difference", local: DIFFERENCE, file: FILE, expected: { b: "2.0.0" } },
		{
			name: "difference by map",
			local: DIFFERENCE.replace('["a"]', '{ a: "" }'),
			file: FILE,
			expected: { b: "2.0.0" },
		},
		{ name: "difference naming a link", local: DIFFERENCE.replace('"a"', '"c"'), file: LINKED, expected: own },
		{ name: "a plain value replaces the map", local: '{ d: "4.0.0" }', file: FILE, expected: { d: "4.0.0" } },
	])("$name", ({ local, file, expected }) =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} local: { overrides: ${local} }`, file);
			expect((yield* t.export()).overrides).toEqual(expected);
			const once = t.text();
			yield* t.export();
			expect(t.text()).toBe(once);
		}).pipe(provideNodeFs),
	);

	it.effect("removes the last entry when a difference names it", () =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} local: { overrides: ${DIFFERENCE} }`, "overrides:\n  a: 1.0.0\n");
			expect((yield* t.export()).overrides ?? {}).toEqual({});
		}).pipe(provideNodeFs),
	);

	it.effect("writes no overrides when a difference finds none in the file", () =>
		Effect.gen(function* () {
			const t = exportFixture(`${CATALOGS} local: { overrides: ${DIFFERENCE} }`, "packages: []\n");
			expect("overrides" in (yield* t.export())).toBe(false);
		}).pipe(provideNodeFs),
	);
});

// #440: an earlier export wrote a declaration through, leaving `packages` as a map.
it.effect.each(["mine", "default"])("repairs a %s catalog an earlier export wrote as a declaration", (name) =>
	Effect.gen(function* () {
		const t = exportFixture(
			`catalogs: { x: { packages: { c: "1" } } }, local: { catalogs: { strategy: "union", value: { ${name}: { packages: { esbuild: "^0.28.2" } } } } }`,
			`catalogs:\n  ${name}:\n    packages:\n      esbuild: ^0.28.2\n    exact: true\n    families:\n      - name: f\n        members: [esbuild]\n    own: ^1.0.0\n    typescript: 5\n`,
		);
		const catalogs = (yield* t.export()).catalogs as Record<string, unknown>;
		expect(catalogs[name]).toEqual({ esbuild: "^0.28.2", own: "^1.0.0", typescript: 5 });
	}).pipe(provideNodeFs),
);
