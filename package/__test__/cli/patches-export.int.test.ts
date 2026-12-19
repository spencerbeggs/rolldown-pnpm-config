/**
 * @module-tag int
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "@effect/vitest";
import { PnpmWorkspaceFile } from "@effected/pnpm";
import { Effect, Result } from "effect";
import { runExport } from "../../src/cli/commands/export.js";
import { runPreviewViews } from "../../src/cli/commands/preview.js";
import { plainText } from "./utils/doc.js";
import { provideNodeFs } from "./utils/fs.js";

const parseWorkspace = (source: string): Record<string, unknown> => ({
	...Result.getOrThrow(PnpmWorkspaceFile.parseResult(source)).value,
});

let root: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "rpc-export-"));
	// a config in examples/savvy with one distributed patch
	mkdirSync(join(root, "examples", "savvy", "public", "patches"), { recursive: true });
	writeFileSync(join(root, "examples", "savvy", "public", "patches", "is-odd@3.0.1.patch"), "diff\n", "utf8");
	writeFileSync(
		join(root, "examples", "savvy", "savvy.build.ts"),
		'import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nPnpmConfigPlugin({ name: "@example/savvy", catalogs: {} });\n',
		"utf8",
	);
	// a root workspace file that already carries a foreign entry and a repo-root entry not owned by the plugin under test
	writeFileSync(
		join(root, "pnpm-workspace.yaml"),
		"patchedDependencies:\n  foo@2.0.0: examples/rolldown/public/patches/foo@2.0.0.patch\n  bar@1.0.0: patches/bar@1.0.0.patch\n",
		"utf8",
	);
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

describe("runExport patch merge", () => {
	it.effect("writes the owned patch with a local path and preserves siblings", () =>
		Effect.gen(function* () {
			const result = yield* runExport({
				configFile: join(root, "examples", "savvy", "savvy.build.ts"),
				workspacePath: join(root, "pnpm-workspace.yaml"),
				preview: false,
			});
			const yaml = readFileSync(result.path, "utf8");
			expect(yaml).toContain("is-odd@3.0.1: examples/savvy/public/patches/is-odd@3.0.1.patch");
			expect(yaml).toContain("foo@2.0.0: examples/rolldown/public/patches/foo@2.0.0.patch");
			expect(yaml).toContain("bar@1.0.0: patches/bar@1.0.0.patch");
			// the distributed .pnpm-config path must NOT leak into the local workspace file
			expect(yaml).not.toContain(".pnpm-config");
		}).pipe(provideNodeFs),
	);

	it.effect("respects an explicit patchedDependencies map and skips discovery", () =>
		Effect.gen(function* () {
			// an explicit hand-authored map is the escape hatch: discovery is skipped on
			// export just as it is on build, so public/patches/is-odd is NOT injected and
			// the explicit entry survives — while existing siblings are still preserved.
			writeFileSync(
				join(root, "examples", "savvy", "savvy.build.ts"),
				'import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nPnpmConfigPlugin({ name: "@example/savvy", catalogs: {}, patchedDependencies: { "left-pad@1.3.0": "manual/left-pad.patch" } });\n',
				"utf8",
			);
			const result = yield* runExport({
				configFile: join(root, "examples", "savvy", "savvy.build.ts"),
				workspacePath: join(root, "pnpm-workspace.yaml"),
				preview: false,
			});
			const yaml = readFileSync(result.path, "utf8");
			// the explicit entry survives (previously dropped by the discovery override)
			expect(yaml).toContain("left-pad@1.3.0: manual/left-pad.patch");
			// discovery is skipped — the public/patches patch is NOT injected
			expect(yaml).not.toContain("is-odd@3.0.1");
			// existing siblings are still preserved
			expect(yaml).toContain("foo@2.0.0: examples/rolldown/public/patches/foo@2.0.0.patch");
			expect(yaml).toContain("bar@1.0.0: patches/bar@1.0.0.patch");
		}).pipe(provideNodeFs),
	);

	it.effect("an explicit plugin patch path beats the file's entry on a shared key", () =>
		Effect.gen(function* () {
			writeFileSync(
				join(root, "examples", "savvy", "savvy.build.ts"),
				'import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nPnpmConfigPlugin({ name: "@example/savvy", catalogs: {}, patchedDependencies: { "bar@1.0.0": "manual/bar.patch" } });\n',
				"utf8",
			);
			const result = yield* runExport({
				configFile: join(root, "examples", "savvy", "savvy.build.ts"),
				workspacePath: join(root, "pnpm-workspace.yaml"),
				preview: false,
			});
			const yaml = readFileSync(result.path, "utf8");
			expect(yaml).toContain("bar@1.0.0: manual/bar.patch");
			expect(yaml).not.toContain("patches/bar@1.0.0.patch");
			expect(yaml).toContain("foo@2.0.0: examples/rolldown/public/patches/foo@2.0.0.patch");
		}).pipe(provideNodeFs),
	);

	it.effect("local.patchedDependencies merge upserts a key the file already holds", () =>
		Effect.gen(function* () {
			writeFileSync(
				join(root, "examples", "savvy", "savvy.build.ts"),
				'import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nPnpmConfigPlugin({ name: "@example/savvy", catalogs: {}, patchedDependencies: { "left-pad@1.3.0": "manual/left-pad.patch" }, local: { patchedDependencies: { strategy: "merge", value: { "bar@1.0.0": "local/bar.patch" } } } });\n',
				"utf8",
			);
			const result = yield* runExport({
				configFile: join(root, "examples", "savvy", "savvy.build.ts"),
				workspacePath: join(root, "pnpm-workspace.yaml"),
				preview: false,
			});
			const yaml = readFileSync(result.path, "utf8");
			expect(yaml).toContain("bar@1.0.0: local/bar.patch");
			expect(yaml).not.toContain("patches/bar@1.0.0.patch");
			expect(yaml).toContain("left-pad@1.3.0: manual/left-pad.patch");
			expect(yaml).toContain("foo@2.0.0: examples/rolldown/public/patches/foo@2.0.0.patch");
		}).pipe(provideNodeFs),
	);

	describe("a workspace file in pnpm 12's section and object forms", () => {
		const authorMap = (map: string) => {
			writeFileSync(
				join(root, "examples", "savvy", "savvy.build.ts"),
				`import { PnpmConfigPlugin } from "rolldown-pnpm-config";\nPnpmConfigPlugin({ name: "@example/savvy", catalogs: {}, patchedDependencies: ${map} });\n`,
				"utf8",
			);
		};
		const exportOnce = () =>
			runExport({
				configFile: join(root, "examples", "savvy", "savvy.build.ts"),
				workspacePath: join(root, "pnpm-workspace.yaml"),
				preview: false,
			});

		it.effect("adds the plugin's patch under rules and keeps unused and the file's rules", () =>
			Effect.gen(function* () {
				writeFileSync(
					join(root, "pnpm-workspace.yaml"),
					"patchedDependencies:\n  rules:\n    b@1.0.0: b.patch\n  unused: ignore\n",
					"utf8",
				);
				const result = yield* exportOnce();
				const yaml = readFileSync(result.path, "utf8");
				expect(parseWorkspace(yaml).patchedDependencies).toEqual({
					rules: { "b@1.0.0": "b.patch", "is-odd@3.0.1": "examples/savvy/public/patches/is-odd@3.0.1.patch" },
					unused: "ignore",
				});
			}).pipe(provideNodeFs),
		);

		it.effect("keeps a section's per-patch objects and the plugin's path wins with their options kept", () =>
			Effect.gen(function* () {
				writeFileSync(
					join(root, "pnpm-workspace.yaml"),
					[
						"patchedDependencies:",
						"  rules:",
						"    b@1.0.0:",
						"      path: b.patch",
						"      unused: warn",
						"      fixes:",
						"        - CVE-1",
						"    is-odd@3.0.1:",
						"      path: old/is-odd.patch",
						"      unused: error",
						"  unused: ignore",
						"",
					].join("\n"),
					"utf8",
				);
				const result = yield* exportOnce();
				expect(parseWorkspace(readFileSync(result.path, "utf8")).patchedDependencies).toEqual({
					rules: {
						"b@1.0.0": { path: "b.patch", unused: "warn", fixes: ["CVE-1"] },
						"is-odd@3.0.1": { path: "examples/savvy/public/patches/is-odd@3.0.1.patch", unused: "error" },
					},
					unused: "ignore",
				});
			}).pipe(provideNodeFs),
		);

		it.effect("gives a section without rules a rules mapping", () =>
			Effect.gen(function* () {
				writeFileSync(join(root, "pnpm-workspace.yaml"), "patchedDependencies:\n  unused: warn\n", "utf8");
				const result = yield* exportOnce();
				expect(parseWorkspace(readFileSync(result.path, "utf8")).patchedDependencies).toEqual({
					rules: { "is-odd@3.0.1": "examples/savvy/public/patches/is-odd@3.0.1.patch" },
					unused: "warn",
				});
			}).pipe(provideNodeFs),
		);

		it.effect("keeps a flat map's per-patch object and does not move the map into a section", () =>
			Effect.gen(function* () {
				writeFileSync(
					join(root, "pnpm-workspace.yaml"),
					"patchedDependencies:\n  b@1.0.0:\n    path: b.patch\n    fixes:\n      - CVE-1\n  c@1.0.0: c.patch\n",
					"utf8",
				);
				const result = yield* exportOnce();
				expect(parseWorkspace(readFileSync(result.path, "utf8")).patchedDependencies).toEqual({
					"b@1.0.0": { path: "b.patch", fixes: ["CVE-1"] },
					"c@1.0.0": "c.patch",
					"is-odd@3.0.1": "examples/savvy/public/patches/is-odd@3.0.1.patch",
				});
			}).pipe(provideNodeFs),
		);

		it.effect("reads a flat map with packages named rules and unused as a map", () =>
			Effect.gen(function* () {
				writeFileSync(
					join(root, "pnpm-workspace.yaml"),
					"patchedDependencies:\n  rules: rules.patch\n  unused: unused.patch\n",
					"utf8",
				);
				const result = yield* exportOnce();
				expect(parseWorkspace(readFileSync(result.path, "utf8")).patchedDependencies).toEqual({
					rules: "rules.patch",
					unused: "unused.patch",
					"is-odd@3.0.1": "examples/savvy/public/patches/is-odd@3.0.1.patch",
				});
			}).pipe(provideNodeFs),
		);

		it.effect("leaves a section the plugin adds nothing to as it is", () =>
			Effect.gen(function* () {
				const source =
					"patchedDependencies:\n  rules:\n    b@1.0.0:\n      path: b.patch\n      fixes:\n        - CVE-1\n  unused: ignore\n";
				writeFileSync(join(root, "pnpm-workspace.yaml"), source, "utf8");
				// An explicit empty map: the plugin contributes no patch.
				authorMap("{}");
				const result = yield* exportOnce();
				// The only addition is the empty `catalogs` every export writes.
				expect(readFileSync(result.path, "utf8")).toBe(`${source}catalogs: {}\n`);
			}).pipe(provideNodeFs),
		);

		it.effect("a second export changes nothing", () =>
			Effect.gen(function* () {
				writeFileSync(
					join(root, "pnpm-workspace.yaml"),
					"patchedDependencies:\n  rules:\n    b@1.0.0:\n      path: b.patch\n      unused: warn\n  unused: ignore\n",
					"utf8",
				);
				const first = yield* exportOnce();
				const afterFirst = readFileSync(first.path, "utf8");
				const second = yield* exportOnce();
				expect(readFileSync(second.path, "utf8")).toBe(afterFirst);
			}).pipe(provideNodeFs),
		);

		it.effect("an explicit plugin map lands under rules and beats the file's path", () =>
			Effect.gen(function* () {
				writeFileSync(
					join(root, "pnpm-workspace.yaml"),
					"patchedDependencies:\n  rules:\n    b@1.0.0: b.patch\n",
					"utf8",
				);
				authorMap('{ "b@1.0.0": "manual/b.patch", "left-pad@1.3.0": "manual/left-pad.patch" }');
				const result = yield* exportOnce();
				expect(parseWorkspace(readFileSync(result.path, "utf8")).patchedDependencies).toEqual({
					rules: { "b@1.0.0": "manual/b.patch", "left-pad@1.3.0": "manual/left-pad.patch" },
				});
			}).pipe(provideNodeFs),
		);

		it.effect("fails, and writes nothing, for section keys beside package entries", () =>
			Effect.gen(function* () {
				const source = "patchedDependencies:\n  unused: ignore\n  a@1.0.0: a.patch\n";
				writeFileSync(join(root, "pnpm-workspace.yaml"), source, "utf8");
				const error = yield* Effect.flip(exportOnce());
				expect(error.message).toContain('"a@1.0.0" beside `rules` or `unused`');
				expect(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8")).toBe(source);
				const preview = yield* Effect.flip(
					runPreviewViews({
						configFile: join(root, "examples", "savvy", "savvy.build.ts"),
						workspacePath: join(root, "pnpm-workspace.yaml"),
					}),
				);
				expect(preview.message).toContain('"a@1.0.0" beside `rules` or `unused`');
			}).pipe(provideNodeFs),
		);

		it.effect("preview shows an explicit plugin map under rules, as export writes it", () =>
			Effect.gen(function* () {
				writeFileSync(
					join(root, "pnpm-workspace.yaml"),
					"patchedDependencies:\n  rules:\n    b@1.0.0: b.patch\n",
					"utf8",
				);
				authorMap('{ "left-pad@1.3.0": "manual/left-pad.patch" }');
				const views = yield* runPreviewViews({
					configFile: join(root, "examples", "savvy", "savvy.build.ts"),
					workspacePath: join(root, "pnpm-workspace.yaml"),
				});
				const text = plainText(views.full);
				expect(text).toMatch(/rules:/);
				expect(text).toMatch(/left-pad@1\.3\.0: manual\/left-pad\.patch/);
				// Both entries sit at the same depth, under `rules`, not beside it.
				const column = (needle: string) => (text.split("\n").find((l) => l.includes(needle)) ?? "").indexOf(needle);
				expect(column("left-pad@1.3.0")).toBeGreaterThan(0);
				expect(column("left-pad@1.3.0")).toBe(column("b@1.0.0"));
			}).pipe(provideNodeFs),
		);

		it.effect("preview on a file with a section writes nothing and does not fail", () =>
			Effect.gen(function* () {
				const source = "patchedDependencies:\n  rules:\n    b@1.0.0: b.patch\n  unused: ignore\n";
				writeFileSync(join(root, "pnpm-workspace.yaml"), source, "utf8");
				yield* runPreviewViews({
					configFile: join(root, "examples", "savvy", "savvy.build.ts"),
					workspacePath: join(root, "pnpm-workspace.yaml"),
				});
				expect(readFileSync(join(root, "pnpm-workspace.yaml"), "utf8")).toBe(source);
			}).pipe(provideNodeFs),
		);
	});
});
