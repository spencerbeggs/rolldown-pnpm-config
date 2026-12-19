import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { freeze } from "../../src/plugin/freeze.js";
import type { ManifestOptions } from "../../src/runtime/index.js";
import { createHooks } from "../../src/runtime/index.js";

const catalogsManifest = { catalogs: { strategy: "catalogs", enforcement: "warn" as const } };

afterEach(() => vi.restoreAllMocks());

describe("createHooks", () => {
	it("merges frozen catalogs into config; local entries win per package", () => {
		const hooks = createHooks({ catalogs: { default: { a: "1.0.0", b: "2.0.0" } } }, catalogsManifest, "@acme/cfg");
		const result = hooks.updateConfig({ catalogs: { default: { b: "9.9.9", c: "3.0.0" } } });
		expect(result.catalogs).toEqual({ default: { a: "1.0.0", b: "9.9.9", c: "3.0.0" } });
	});

	it("adds a frozen catalog absent from local config", () => {
		const hooks = createHooks({ catalogs: { default: { a: "1.0.0" } } }, catalogsManifest, "@acme/cfg");
		const result = hooks.updateConfig({});
		expect(result.catalogs).toEqual({ default: { a: "1.0.0" } });
	});

	it("preserves unrelated config fields", () => {
		const hooks = createHooks({ catalogs: {} }, catalogsManifest, "@acme/cfg");
		const result = hooks.updateConfig({ minimumReleaseAge: 1440 });
		expect(result.minimumReleaseAge).toBe(1440);
	});

	it("merges a folded default catalog with pnpm's catalogs.default", () => {
		const { base, manifest, name } = Effect.runSync(freeze({ name: "@acme/cfg", catalogs: {}, catalog: { a: "^1" } }));
		const out = createHooks(base, manifest, name).updateConfig({ catalogs: { default: { b: "^2" } } });
		expect(out.catalogs?.default).toEqual({ a: "^1", b: "^2" });
		expect(out.catalog).toBeUndefined();
	});

	it("local divergence on the default catalog warns", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const { base, manifest, name } = Effect.runSync(freeze({ name: "@acme/cfg", catalogs: {}, catalog: { a: "^1" } }));
		createHooks(base, manifest, name).updateConfig({ catalogs: { default: { a: "^9" } } });
		const printed = warn.mock.calls.map((c) => String(c[0])).join("\n");
		expect(printed).toContain("catalogs.default.a");
	});

	it("overrides from the nested form merge flat", () => {
		const { base, manifest, name } = Effect.runSync(
			freeze({ name: "@acme/cfg", catalogs: {}, overrides: { rules: { a: "1" } } }),
		);
		const out = createHooks(base, manifest, name).updateConfig({ overrides: { b: "2" } });
		expect(out.overrides).toEqual({ a: "1", b: "2" });
	});
});

describe("createHooks over family-generated overrides", () => {
	const hooksFor = (name: string, version: string, overrides?: unknown) => {
		const config = {
			name,
			...(overrides === undefined ? {} : { overrides }),
			catalogs: {
				fam: { packages: { x: version }, families: [{ name: "f", members: ["x"], owners: ["own"] }] },
			},
		};
		const frozen = Effect.runSync(freeze(config as never));
		// The payload ships as JSON in the pnpmfile.
		const { base, manifest } = JSON.parse(JSON.stringify(frozen)) as typeof frozen;
		return createHooks(base, manifest, name);
	};

	it("a consumer's untyped key replaces the generated pin and warns", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const out = hooksFor("@acme/a", "6.0.0").updateConfig({ overrides: { "own>x": "7.0.0" } });
		expect(out.overrides).toEqual({ "own>x": "7.0.0" });
		expect(warn.mock.calls.join("\n")).toContain("overrides.own>x");
	});

	it("fails the install under error enforcement", () => {
		const hooks = hooksFor("@acme/a", "6.0.0", { value: {}, enforcement: "error" });
		expect(() => hooks.updateConfig({ overrides: { "own>x": "7.0.0" } })).toThrow(/own>x/);
	});

	it("keeps a :prod key the author wrote by hand", () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const out = hooksFor("@acme/a", "6.0.0", { "own>x:prod": "5.0.0" }).updateConfig({
			overrides: { "own>x": "7.0.0" },
		});
		expect(out.overrides).toEqual({ "own>x:prod": "5.0.0", "own>x": "7.0.0" });
	});

	it("lets the consumer win through a chain of two plugins, and the first plugin win without one", () => {
		vi.spyOn(console, "warn").mockImplementation(() => {});
		const chain = (overrides: Record<string, string>) =>
			hooksFor("@acme/b", "6.1.0").updateConfig(hooksFor("@acme/a", "6.0.0").updateConfig({ overrides })).overrides;
		expect(chain({ "own>x": "7.0.0" })).toEqual({ "own>x": "7.0.0" });
		expect(chain({ "own>x@>=6": "7.0.0" })).toEqual({ "own>x": "6.0.0", "own>x@>=6": "7.0.0" });
		expect(chain({ "own>x:peer": "*" })).toEqual({ "own>x:prod": "6.0.0", "own>x:peer": "*" });
	});
});

describe("createHooks over a converted deprecated setting", () => {
	const hooksFor = (config: Record<string, unknown>) => {
		const { base, manifest, name } = Effect.runSync(freeze({ name: "@acme/cfg", catalogs: {}, ...config } as never));
		return createHooks(base, manifest, name);
	};

	it("adds a managed auditLevel to a consumer audit that sets only ignore", () => {
		const out = hooksFor({ auditLevel: "high" }).updateConfig({ audit: { ignore: ["GHSA-a"] } });
		expect(out.audit).toEqual({ level: "high", ignore: ["GHSA-a"] });
		expect(out).not.toHaveProperty("auditLevel");
	});

	it("lets the consumer's audit.level win over a managed auditLevel", () => {
		const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
		const out = hooksFor({ auditLevel: "high" }).updateConfig({ audit: { level: "low" } });
		expect(out.audit).toEqual({ level: "low" });
		expect(warn).not.toHaveBeenCalled();
	});

	it("merges a managed updateConfig with a consumer update.ignoreDeps", () => {
		const out = hooksFor({ updateConfig: { ignoreDependencies: ["typescript"] } }).updateConfig({
			update: { ignoreDeps: ["eslint"] },
		});
		expect((out.update as { ignoreDeps: string[] }).ignoreDeps.slice().sort()).toEqual(["eslint", "typescript"]);
		expect(out).not.toHaveProperty("updateConfig");
	});
});

describe("createHooks over pnpm's pre-filled defaults", () => {
	const roots: string[] = [];
	const tempDir = (file?: string, text?: string): string => {
		const root = mkdtempSync(join(tmpdir(), "rpc-prefilled-"));
		roots.push(root);
		if (file !== undefined && text !== undefined) writeFileSync(join(root, file), text);
		return root;
	};
	const workspace = (text: string): string => tempDir("pnpm-workspace.yaml", text);
	afterEach(() => {
		vi.unstubAllEnvs();
		for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
	});

	const DEDUPE: ManifestOptions = { prefilled: [false], declaredAs: ["dedupePeers"] };

	/** `dedupePeers` after the hook, for a managed `true`. */
	const dedupePeers = (
		workspaceDir: string,
		incoming: unknown,
		options: ManifestOptions = DEDUPE,
		configDir?: string,
	) =>
		createHooks(
			{ dedupePeers: true },
			{ dedupePeers: { strategy: "scalar", enforcement: "absent", options } },
			"p",
		).updateConfig({ workspaceDir, configDir: configDir ?? tempDir(), dedupePeers: incoming }).dedupePeers;

	it.each([
		["a file without the key", "packages: []\n", true],
		["a file declaring the key", "dedupePeers: false\n", false],
		["no file", undefined, true],
		["a file that cannot be scanned", "{ packages: [] }", false],
	])("with %s, a pre-filled false gives %j -> %s", (_, text, expected) => {
		expect(dedupePeers(text === undefined ? tempDir() : workspace(text), false)).toBe(expected);
	});

	it("keeps an undeclared value that is not the default", () => {
		const options: ManifestOptions = { prefilled: ["isolated"], declaredAs: ["nodeLinker"] };
		const out = createHooks(
			{ nodeLinker: "hoisted" },
			{ nodeLinker: { strategy: "scalar", enforcement: "absent", options } },
			"p",
		).updateConfig({ workspaceDir: workspace("packages: []\n"), nodeLinker: "pnp" });
		expect(out.nodeLinker).toBe("pnp");
	});

	it.each(["PNPM_CONFIG_DEDUPE_PEERS", "pnpm_config_dedupe_peers"])("%s=false keeps the incoming false", (name) => {
		vi.stubEnv(name, "false");
		const dir = workspace("packages: []\n");
		expect(dedupePeers(dir, false, { ...DEDUPE, declaredSources: ["env"] })).toBe(false);
		expect(dedupePeers(dir, false)).toBe(true);
	});

	it("counts a key in the global config only where pnpm reads it there", () => {
		const dir = workspace("packages: []\n");
		const configDir = tempDir("config.yaml", "dedupePeers: false\n");
		expect(dedupePeers(dir, false, { ...DEDUPE, declaredSources: ["global"] }, configDir)).toBe(false);
		expect(dedupePeers(dir, false, { ...DEDUPE, declaredSources: ["env"] }, configDir)).toBe(true);
	});

	describe("through freeze", () => {
		const run = (config: object, text: string, incoming: Record<string, unknown>) => {
			const { base, manifest, name } = Effect.runSync(freeze({ name: "p", catalogs: {}, ...config }));
			return createHooks(base, manifest, name).updateConfig({
				workspaceDir: workspace(text),
				configDir: tempDir(),
				...incoming,
			});
		};

		it("replaces an undeclared default list, even with an empty one, and adds to a declared one", () => {
			const incoming = { hoistPattern: ["*"] };
			expect(run({ hoistPattern: ["a"] }, "packages: []\n", incoming).hoistPattern).toEqual(["a"]);
			expect(run({ hoistPattern: [] }, "packages: []\n", incoming).hoistPattern).toEqual([]);
			expect(run({ hoistPattern: ["a"] }, 'hoistPattern: ["*"]\n', incoming).hoistPattern).toEqual(["*", "a"]);
		});

		it("keeps an incoming value whose default pnpm computes, since it may be a command-line flag", () => {
			const out = run({ networkConcurrency: 2 }, "packages: []\n", { networkConcurrency: 7 });
			expect(out.networkConcurrency).toBe(7);
		});

		it("does not report a pre-filled default as a security override", () => {
			const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
			const incoming = { trustLockfile: false, strictDepBuilds: true };
			const out = run({ strictDepBuilds: false, trustLockfile: true }, "packages: []\n", incoming);
			expect(out).toMatchObject({ strictDepBuilds: false, trustLockfile: true });
			expect(warn).not.toHaveBeenCalled();
		});

		it.each([
			["a section with unused", "  rules:\n    a@1.0.0: a.patch\n  unused: error\n", false],
			["a section with only rules", "  rules:\n    a@1.0.0: a.patch\n", true],
			["a plain map", "  a@1.0.0: a.patch\n", true],
			["an entry with its own unused", "  a@1.0.0:\n    path: a.patch\n    unused: error\n", true],
		])("with patchedDependencies as %s, a managed allowUnusedPatches gives %j -> %s", (_, patches, expected) => {
			const text = `packages: []\npatchedDependencies:\n${patches}`;
			const out = run({ allowUnusedPatches: true }, text, { allowUnusedPatches: false });
			expect(out.allowUnusedPatches).toBe(expected);
		});

		it.each([
			["the nested form", "catalog:\n  entries: {}\n  unused: ignore\n"],
			["a deprecated spelling", "cleanupUnusedCatalogs: false\n"],
		])("honours catalogPrune declared as %s", (_, text) => {
			const incoming = { catalogPrune: false };
			expect(run({ catalogPrune: true }, text, incoming).catalogPrune).toBe(false);
			expect(run({ catalogPrune: true }, "packages: []\n", incoming).catalogPrune).toBe(true);
		});
	});
});
