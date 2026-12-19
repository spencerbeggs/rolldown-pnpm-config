import { describe, expect, it } from "vitest";
import { modernize } from "../../src/plugin/deprecations.js";

describe("modernize", () => {
	it("moves auditLevel and auditConfig into audit", () => {
		const r = modernize({ auditLevel: "high", auditConfig: { ignoreGhsas: ["GHSA-aaaa-bbbb-cccc"] } });
		expect(r.config).toEqual({ audit: { level: "high", ignore: ["GHSA-aaaa-bbbb-cccc"] } });
		expect(r.warnings).toHaveLength(2);
	});

	it("names the setting and its successor in each warning", () => {
		const r = modernize({ auditLevel: "high", updateConfig: { ignoreDependencies: ["x"] } });
		expect(r.warnings).toEqual([
			"`auditLevel` is deprecated in pnpm 12 and not read by pnpm 13; it was converted to `audit.level`.",
			"`updateConfig` is deprecated in pnpm 12 and not read by pnpm 13; it was converted to `update`.",
		]);
	});

	it("converts sideEffectsCacheReadonly to the sideEffectsCache pair", () => {
		const r = modernize({ sideEffectsCacheReadonly: true });
		expect(r.config).toEqual({ sideEffectsCache: { read: true, write: false } });
		expect(r.warnings).toEqual([
			"`sideEffectsCacheReadonly` is deprecated in pnpm 12 and not read by pnpm 13; it was converted to `sideEffectsCache.read` and `sideEffectsCache.write`.",
		]);
	});

	it("drops a sideEffectsCacheReadonly that says what pnpm does anyway", () => {
		const r = modernize({ sideEffectsCacheReadonly: false, name: "x" });
		expect(r.config).toEqual({ name: "x" });
		expect(r.warnings).toEqual([
			"`sideEffectsCacheReadonly` is deprecated in pnpm 12 and not read by pnpm 13; it was removed because its value is what pnpm does without it.",
		]);
	});

	it("merges auditLevel into an audit that has no level", () => {
		const r = modernize({ auditLevel: "high", audit: { ignore: ["GHSA-aaaa-bbbb-cccc"] } });
		expect(r.config).toEqual({ audit: { level: "high", ignore: ["GHSA-aaaa-bbbb-cccc"] } });
	});

	it("keeps the enforcement of a wrapped field", () => {
		expect(modernize({ updateConfig: { value: { ignoreDependencies: ["x"] }, enforcement: "warn" } }).config).toEqual({
			update: { value: { ignoreDeps: ["x"] }, enforcement: "warn" },
		});
	});

	it("keeps the enforcement of a wrapped successor it merges into", () => {
		const r = modernize({ auditLevel: "high", audit: { value: { ignore: ["a"] }, enforcement: "error" } });
		expect(r.config).toEqual({ audit: { value: { level: "high", ignore: ["a"] }, enforcement: "error" } });
	});

	it("agrees when two wrapped settings share one enforcement", () => {
		const r = modernize({
			auditLevel: { value: "high", enforcement: "error" },
			auditConfig: { value: { ignoreGhsas: ["a"] }, enforcement: "error" },
		});
		expect(r.config).toEqual({ audit: { value: { level: "high", ignore: ["a"] }, enforcement: "error" } });
	});

	it("refuses two wrapped settings that merge with different enforcement", () => {
		expect(() =>
			modernize({
				auditLevel: { value: "high", enforcement: "warn" },
				auditConfig: { value: { ignoreGhsas: ["a"] }, enforcement: "error" },
			}),
		).toThrow(/auditLevel.*warn.*auditConfig.*error/);
	});

	it("refuses a converted setting whose enforcement differs from the successor's", () => {
		expect(() =>
			modernize({
				auditLevel: { value: "high", enforcement: "warn" },
				audit: { value: { ignore: ["a"] }, enforcement: "error" },
			}),
		).toThrow(/auditLevel.*warn.*audit.*error/);
	});

	it("refuses a setting authored in both spellings", () => {
		expect(() => modernize({ auditLevel: "high", audit: { level: "low" } })).toThrow(/auditLevel.*audit\.level/);
	});

	it("leaves peerDependencyRules in place", () => {
		const rules = { allowedVersions: { "a>b": "1" } };
		const r = modernize({ peerDependencyRules: rules });
		expect(r.config).toEqual({ peerDependencyRules: rules });
		expect(r.warnings).toEqual([]);
	});

	it("leaves a setting whose successor is overrides or catalog alone", () => {
		const input = { warnUnusedOverrides: false, catalogPrune: true, cleanupUnusedCatalogs: true };
		const r = modernize(input);
		expect(r.config).toEqual(input);
		expect(r.warnings).toEqual([]);
	});

	it("leaves a value the kit refuses where it is", () => {
		const input = { auditConfig: { ignoreCves: ["CVE-1"] } };
		expect(modernize(input).config).toEqual(input);
	});

	it("keeps a setting as authored when the kit leaves part of it behind", () => {
		const auditConfig = { ignoreGhsas: ["GHSA-aaaa-bbbb-cccc"], ignoreCves: ["CVE-1"] };
		const r = modernize({ auditConfig });
		expect(r.config).toEqual({ auditConfig });
		expect(r.warnings).toEqual([]);
	});

	it("still converts the other settings beside one it keeps", () => {
		const auditConfig = { ignoreGhsas: ["GHSA-aaaa-bbbb-cccc"], ignoreCves: ["CVE-1"] };
		const r = modernize({ auditLevel: "high", auditConfig });
		expect(r.config).toEqual({ audit: { level: "high" }, auditConfig });
		expect(r.warnings).toHaveLength(1);
		expect(r.warnings[0]).toContain("`auditLevel`");
	});

	it("tells the author that pnpm ignores the old setting beside the new one", () => {
		expect(() => modernize({ updateConfig: { ignoreDependencies: ["x"] }, update: { ignoreDeps: ["y"] } })).toThrow(
			/updateConfig.*ignored.*update.*move/,
		);
	});

	it("refuses wrapper options that differ between merged settings", () => {
		expect(() =>
			modernize({
				auditLevel: { value: "high", excludeByRepo: { a: ["x"] } },
				auditConfig: { value: { ignoreGhsas: ["g"] }, excludeByRepo: { b: ["y"] } },
			}),
		).toThrow(/auditLevel.*auditConfig.*excludeByRepo/);
	});

	it("keeps a wrapper option the merged settings agree on", () => {
		const excludeByRepo = { a: ["x"] };
		const r = modernize({
			auditLevel: { value: "high", excludeByRepo },
			auditConfig: { value: { ignoreGhsas: ["g"] }, excludeByRepo: { a: ["x"] } },
		});
		expect(r.config).toEqual({ audit: { value: { level: "high", ignore: ["g"] }, excludeByRepo } });
	});

	it("does not touch the input", () => {
		const input = { auditLevel: "high" };
		modernize(input);
		expect(input).toEqual({ auditLevel: "high" });
	});
});
