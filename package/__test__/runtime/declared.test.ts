import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { declaredIn, readDeclared } from "../../src/runtime/declared.js";

const scan = (source: string): ((path: string) => boolean) => {
	const has = declaredIn(source);
	if (has === undefined) throw new Error(`cannot scan ${JSON.stringify(source)}`);
	return has;
};

describe("declaredIn", () => {
	it("finds plain and quoted top-level keys, not nested ones or comments", () => {
		const has = scan(
			"dedupePeers: false\n\"autoInstallPeers\": true\n'hoist' : true\n# saveExact: true\naudit:\n  level: high\n",
		);
		expect(["dedupePeers", "autoInstallPeers", "hoist", "audit"].map(has)).toEqual([true, true, true, true]);
		expect(["saveExact", "level"].map(has)).toEqual([false, false]);
	});

	it("finds a section sub-key", () => {
		const has = scan("overrides:\n  unused: warn\n  rules:\n    a: 1.0.0\n");
		expect(has("overrides.unused")).toBe(true);
		expect(has("overrides.a")).toBe(false);
		expect(has("catalog.unused")).toBe(false);
	});

	it.each([
		["flow style", "overrides: { a: 1.0.0 }\n"],
		["multi-line flow style", "overrides: {\n  a: 1.0.0\n}\n"],
		["an alias", "packages: &x []\noverrides: *x\n"],
		["an anchor", "overrides: &x\n  a: 1.0.0\n"],
		["a nested merge key", "overrides:\n  <<: *x\n"],
		["an escaped key", 'overrides:\n  "unuse\\u0064": warn\n'],
	])("counts every sub-key of a section written with %s as declared", (_, source) => {
		expect(scan(source)("overrides.unused")).toBe(true);
	});

	it("accepts a quoted key with no space after the colon, and only a quoted one", () => {
		const has = scan('"dedupePeers":false\n\'overrides\':\n  "unused":warn\n"catalog":{a: 1.0.0}\n');
		expect(["dedupePeers", "overrides", "overrides.unused", "catalog.unused"].map(has)).toEqual([
			true,
			true,
			true,
			true,
		]);
		expect(has("overrides.rules")).toBe(false);
		expect(declaredIn("dedupePeers:false\n")).toBeUndefined();
	});

	it("gives a scalar or list section no sub-keys", () => {
		const has = scan("sideEffectsCache: true # write: false\npublicHoistPattern:\n  - write\n");
		expect(has("sideEffectsCache.write")).toBe(false);
		expect(has("publicHoistPattern.write")).toBe(false);
	});

	it("reads past lists at column zero, multi-line flow lists, block scalars, CRLF and a document start", () => {
		const has = scan(
			"\uFEFF--- # settings\r\npackages:\r\n- a\r\n- b\r\npublicHoistPattern: [\r\n  x,\r\n]\r\nnodeOptions: |\r\n  hoist: no\r\n\r\nsaveExact: true\r\n",
		);
		expect(["packages", "publicHoistPattern", "nodeOptions", "saveExact"].map(has)).toEqual([true, true, true, true]);
		expect(has("hoist")).toBe(false);
	});

	it("declares nothing in an empty file", () => {
		expect(scan("")("dedupePeers")).toBe(false);
		expect(scan("# only a comment\n\n")("dedupePeers")).toBe(false);
	});

	it.each([
		"{ dedupePeers: false }",
		"include:\n  - ./policy.yaml\n",
		"<<: *shared\n",
		'"<<": *shared\n',
		"packages: []\n---\ndedupePeers: false\n",
		"--- { dedupePeers: false }\n",
		"  dedupePeers: false\n",
		"\tdedupePeers: false\n",
		"? dedupePeers\n: false\n",
		'"dedupe\\u0050eers": false\n',
		"&a dedupePeers: false\n",
	])("cannot scan %j", (source) => {
		expect(declaredIn(source)).toBeUndefined();
	});
});

describe("readDeclared", () => {
	const roots: string[] = [];
	const tempDir = (files: Record<string, string> = {}): string => {
		const root = mkdtempSync(join(tmpdir(), "rpc-declared-"));
		roots.push(root);
		for (const [name, text] of Object.entries(files)) writeFileSync(join(root, name), text);
		return root;
	};
	afterEach(() => {
		vi.unstubAllEnvs();
		for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
	});

	it("reads the workspace file from workspaceDir, then lockfileDir, then dir", () => {
		const declaring = tempDir({ "pnpm-workspace.yaml": "dedupePeers: false\n" });
		const other = tempDir({ "pnpm-workspace.yaml": "packages: []\n" });
		expect(readDeclared({ workspaceDir: declaring, lockfileDir: other, dir: other })?.workspace("dedupePeers")).toBe(
			true,
		);
		expect(readDeclared({ lockfileDir: declaring, dir: other })?.workspace("dedupePeers")).toBe(true);
		expect(readDeclared({ dir: declaring })?.workspace("dedupePeers")).toBe(true);
	});

	it("declares nothing for a missing file", () => {
		const declared = readDeclared({ workspaceDir: tempDir(), configDir: tempDir() });
		expect(declared?.workspace("dedupePeers")).toBe(false);
		expect(declared?.global("dedupePeers")).toBe(false);
	});

	it("is undefined when the workspace file cannot be scanned, read or located", () => {
		expect(readDeclared({ workspaceDir: tempDir({ "pnpm-workspace.yaml": "{ packages: [] }" }) })).toBeUndefined();
		const unreadable = tempDir();
		mkdirSync(join(unreadable, "pnpm-workspace.yaml"));
		expect(readDeclared({ workspaceDir: unreadable })).toBeUndefined();
		expect(readDeclared({})).toBeUndefined();
	});

	it("counts a global file it cannot scan as declaring every key", () => {
		const workspaceDir = tempDir();
		const declared = (text: string) => readDeclared({ workspaceDir, configDir: tempDir({ "config.yaml": text }) });
		expect(declared("saveExact: false\n")?.global("saveExact")).toBe(true);
		expect(declared("saveExact: false\n")?.global("hoist")).toBe(false);
		expect(declared("{ saveExact: false }")?.global("hoist")).toBe(true);
		expect(readDeclared({ workspaceDir })?.global("hoist")).toBe(true);
	});

	it("reads a variable in either case, a sub-key through its section, and an empty one as unset", () => {
		vi.stubEnv("PNPM_CONFIG_DEDUPE_PEERS", "false");
		vi.stubEnv("pnpm_config_auto_install_peers", "true");
		vi.stubEnv("PNPM_CONFIG_SIDE_EFFECTS_CACHE", '{"write":true}');
		vi.stubEnv("PNPM_CONFIG_SAVE_EXACT", "");
		const env = readDeclared({ workspaceDir: tempDir() })?.env;
		expect(["dedupePeers", "autoInstallPeers", "sideEffectsCache.write"].map((p) => env?.(p))).toEqual([
			true,
			true,
			true,
		]);
		expect(["saveExact", "hoist"].map((p) => env?.(p))).toEqual([false, false]);
	});
});
