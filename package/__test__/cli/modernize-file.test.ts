import { describe, expect, it } from "vitest";
import { modernizeFile, modernizeParsed } from "../../src/cli/modernize-file.js";

describe("modernizeFile", () => {
	it("writes overrides.unused", () => {
		expect(
			modernizeFile({ overrides: { a: "1.0.0" }, warnUnusedOverrides: false }, new Set(["warnUnusedOverrides"]), 12),
		).toEqual({
			overrides: { rules: { a: "1.0.0" }, unused: "ignore" },
		});
	});
	it("moves the default catalog under catalog to hold the prune policy on 12", () => {
		expect(
			modernizeFile(
				{ catalogs: { default: { a: "1" }, x: { b: "1" } }, catalogPrune: true },
				new Set(["catalogPrune"]),
				12,
			),
		).toEqual({
			catalog: { entries: { a: "1" }, unused: "prune" },
			catalogs: { x: { b: "1" } },
		});
	});
	it("leaves no empty catalogs behind when the default catalog was the only one", () => {
		expect(
			modernizeFile({ catalogs: { default: { a: "1" } }, catalogPrune: true }, new Set(["catalogPrune"]), 12),
		).toEqual({ catalog: { entries: { a: "1" }, unused: "prune" } });
	});
	it("gives each catalog its own policy on 13", () => {
		expect(modernizeFile({ catalogs: { x: { b: "1" } }, catalogPrune: true }, new Set(["catalogPrune"]), 13)).toEqual({
			catalogs: { x: { entries: { b: "1" }, unused: "prune" } },
		});
	});
	it("leaves a deprecated setting the plugin does not manage", () => {
		expect(modernizeFile({ auditLevel: "high" }, new Set(["overrides"]), 12)).toEqual({ auditLevel: "high" });
	});
	it("leaves peerDependencyRules and everything outside the managed groups", () => {
		const file = {
			peerDependencyRules: { allowAny: ["x"] },
			updateConfig: { ignoreDependencies: ["y"] },
			packages: ["."],
		};
		expect(modernizeFile({ ...file, auditLevel: "low" }, new Set(["audit", "peerDependencyRules"]), 13)).toEqual({
			...file,
			audit: { level: "low" },
		});
	});
	it("keeps a setting the kit refuses as it was", () => {
		const file = { updateConfig: "nonsense", auditLevel: 3, overrides: "x", warnUnusedOverrides: true };
		expect(modernizeFile(file, new Set(["update", "audit", "overrides"]), 12)).toEqual(file);
	});
	it("keeps a partly convertible setting whole beside the part pnpm reads", () => {
		const auditConfig = { ignoreGhsas: ["GHSA-a"], ignoreCves: ["CVE-1"] };
		const once = modernizeFile({ auditConfig }, new Set(["audit"]), 12);
		expect(once).toEqual({ auditConfig, audit: { ignore: ["GHSA-a"] } });
		expect(modernizeFile(once, new Set(["audit"]), 12)).toEqual(once);
	});
	it("does not change its input", () => {
		const file = { catalogs: { default: { a: "1" } }, catalogPrune: true };
		modernizeFile(file, new Set(["catalogPrune"]), 12);
		expect(file).toEqual({ catalogs: { default: { a: "1" } }, catalogPrune: true });
	});
});

describe("modernizeParsed", () => {
	it("converts the sections that merge by key and leaves overrides and catalog to the respelling", () => {
		const file = { auditLevel: "low", overrides: { a: "1" }, warnUnusedOverrides: false, catalogPrune: true };
		expect(modernizeParsed(file, new Set(["audit", "overrides", "catalogs"]))).toEqual({
			audit: { level: "low" },
			overrides: { a: "1" },
			warnUnusedOverrides: false,
			catalogPrune: true,
		});
	});
});
