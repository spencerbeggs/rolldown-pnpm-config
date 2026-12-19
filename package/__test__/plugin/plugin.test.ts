import { Effect } from "effect";
import { describe, expect, it, vi } from "vitest";
import type { PluginConfig } from "../../src/index.js";
import { PnpmConfigPlugin, createPnpmConfigPlugin } from "../../src/plugin/index.js";

const config = {
	name: "@test/cfg",
	catalogs: { silk: { packages: { a: { dependency: "^1.0.0", peer: "^1.0.0" } } } },
} satisfies PluginConfig;

// rolldown hooks can be a function or an object { handler }; normalize for tests.
const callHookWith = <T>(context: object, hook: unknown, ...args: unknown[]): T => {
	const fn = typeof hook === "function" ? hook : (hook as { handler: (...a: unknown[]) => T }).handler;
	return (fn as (...a: unknown[]) => T).apply(context, args);
};
const callHook = <T>(hook: unknown, ...args: unknown[]): T => callHookWith<T>({}, hook, ...args);

describe("PnpmConfigPlugin", () => {
	it("resolves the two virtual specifiers to \\0-prefixed ids and nothing else", () => {
		const plugin = PnpmConfigPlugin(config);
		expect(callHook<string | null>(plugin.resolveId, "rolldown-pnpm-config/virtual/pnpmfile")).toBe(
			"\0rolldown-pnpm-config/virtual/pnpmfile",
		);
		expect(callHook<string | null>(plugin.resolveId, "rolldown-pnpm-config/virtual/catalogs")).toBe(
			"\0rolldown-pnpm-config/virtual/catalogs",
		);
		expect(callHook<string | null>(plugin.resolveId, "some-other-package")).toBeNull();
	});

	it("loads the catalogs module as a Map reflecting the config (incl. peers copy)", async () => {
		const plugin = PnpmConfigPlugin(config);
		const src = await callHook<Promise<string | null>>(plugin.load, "\0rolldown-pnpm-config/virtual/catalogs");
		expect(src).toContain('["silk", new Map([["a", "^1.0.0"]])]');
		expect(src).toContain('["silk:peers", new Map([["a", "^1.0.0"]])]');
		expect(src).not.toContain('["silkPeers"');
	});

	it("loads an opted-in exact catalog into the catalogs module", async () => {
		const plugin = PnpmConfigPlugin({
			name: "@test/cfg",
			catalogs: { effected: { exact: true, packages: { effect: "~4.1.3" } } },
		});
		const src = await callHook<Promise<string | null>>(plugin.load, "\0rolldown-pnpm-config/virtual/catalogs");
		expect(src).toContain('["effected:exact", new Map([["effect", "4.1.3"]])]');
	});

	it("runs freeze exactly once across multiple load calls (memoized across passes)", async () => {
		// Spy returns a fixed frozen value regardless of which config is passed.
		const freezeSpy = vi.fn((_c: PluginConfig) =>
			Effect.succeed({
				name: "@test/cfg",
				base: { catalogs: { silk: { a: "^1.0.0" }, "silk:peers": { a: "^1.0.0" } } },
				manifest: { catalogs: { strategy: "catalogs", enforcement: "warn" as const } },
				warnings: [],
			}),
		);
		const plugin = createPnpmConfigPlugin(config, { freeze: freezeSpy });
		await callHook<Promise<string | null>>(plugin.load, "\0rolldown-pnpm-config/virtual/pnpmfile");
		await callHook<Promise<string | null>>(plugin.load, "\0rolldown-pnpm-config/virtual/catalogs");
		await callHook<Promise<string | null>>(plugin.load, "\0rolldown-pnpm-config/virtual/pnpmfile");
		expect(freezeSpy).toHaveBeenCalledTimes(1);
	});

	it("warns once per warning across load calls, through the bundler's own warn", async () => {
		const freezeSpy = vi.fn((_c: PluginConfig) =>
			Effect.succeed({
				name: "@test/cfg",
				base: { catalogs: {} },
				manifest: { catalogs: { strategy: "catalogs", enforcement: "warn" as const } },
				warnings: ["first", "second"],
			}),
		);
		const warn = vi.fn();
		const plugin = createPnpmConfigPlugin(config, { freeze: freezeSpy });
		await callHookWith<Promise<string | null>>({ warn }, plugin.load, "\0rolldown-pnpm-config/virtual/pnpmfile");
		await callHookWith<Promise<string | null>>({ warn }, plugin.load, "\0rolldown-pnpm-config/virtual/catalogs");
		expect(warn.mock.calls).toEqual([["first"], ["second"]]);
	});

	it("warns when both modules are loaded at once", async () => {
		const freezeSpy = vi.fn((_c: PluginConfig) =>
			Effect.succeed({
				name: "@test/cfg",
				base: { catalogs: {} },
				manifest: { catalogs: { strategy: "catalogs", enforcement: "warn" as const } },
				warnings: ["only"],
			}),
		);
		const warn = vi.fn();
		const plugin = createPnpmConfigPlugin(config, { freeze: freezeSpy });
		await Promise.all([
			callHookWith<Promise<string | null>>({ warn }, plugin.load, "\0rolldown-pnpm-config/virtual/pnpmfile"),
			callHookWith<Promise<string | null>>({ warn }, plugin.load, "\0rolldown-pnpm-config/virtual/catalogs"),
		]);
		expect(warn).toHaveBeenCalledTimes(1);
	});

	it("warns about a deprecated setting from the real freeze", async () => {
		const warn = vi.fn();
		const plugin = PnpmConfigPlugin({ ...config, auditLevel: "high" });
		await callHookWith<Promise<string | null>>({ warn }, plugin.load, "\0rolldown-pnpm-config/virtual/pnpmfile");
		expect(warn).toHaveBeenCalledTimes(1);
		expect(warn.mock.calls[0]?.[0]).toContain("`auditLevel` is deprecated in pnpm 12");
	});

	it("does not warn for a config with nothing deprecated", async () => {
		const warn = vi.fn();
		await callHookWith<Promise<string | null>>(
			{ warn },
			PnpmConfigPlugin(config).load,
			"\0rolldown-pnpm-config/virtual/pnpmfile",
		);
		expect(warn).not.toHaveBeenCalled();
	});
});
