import { PnpmSettingsCatalog } from "@effected/pnpm/settings";
import { Effect, Option } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";
import { deprecationWarnings, modernize } from "../../src/plugin/deprecations.js";
import { freeze } from "../../src/plugin/freeze.js";

/** The kit's pnpm 12 advice for a deprecated setting, read from the catalog. */
const adviceFor = (setting: string): string =>
	Option.getOrThrow(PnpmSettingsCatalog.entries[setting as keyof typeof PnpmSettingsCatalog.entries].deprecation)
		.advice[12] as string;

const PEER_TAIL = {
	allowedVersions:
		'`allowedVersions`: an overrides entry "<parent>><peer>:peer" replaces the declared range instead of adding to it, so list every version you accept.',
	allowAny: '`allowAny`: "<peer>:peer": "*" widens the declared range and changes peer resolution.',
	ignoreMissing:
		'`ignoreMissing` has no equivalent: "<peer>:peer": "-" removes the peer, so the package stops receiving it.',
};

const warningsOf = (config: Record<string, unknown>): readonly string[] =>
	Effect.runSync(freeze({ name: "@test/cfg", catalogs: {}, ...config } as never)).warnings;

afterEach(() => vi.restoreAllMocks());

describe("modernize", () => {
	it("throws when the kit leaves a part it names no setting to leave out for", () => {
		const convert = vi.spyOn(PnpmSettingsCatalog, "convertDeprecated");
		convert.mockImplementation((settings) => {
			if (convert.mock.calls.length > 3) throw new Error("looped");
			return {
				settings: { ...settings, stranger: 1 },
				converted: [{ setting: "stranger", to: ["audit.level"], outcome: "moved" }],
				unconverted: [],
			} as never;
		});
		expect(() => modernize({ auditLevel: "high" })).toThrow(/Cannot convert `stranger`/);
	});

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

describe("deprecationWarnings", () => {
	it("says a kept setting is deprecated, with the kit's pnpm 12 advice", () => {
		const authored = { ignoredOptionalDependencies: ["a"] };
		const advice = adviceFor("ignoredOptionalDependencies").replace(/\.$/, "");
		expect(deprecationWarnings(authored, authored)).toEqual([
			`\`ignoredOptionalDependencies\` is deprecated in pnpm 12 and not read by pnpm 13: ${advice}.`,
		]);
	});

	it("gives one warning for each kept setting, in the order they were authored", () => {
		const authored = { dedupePeers: true, cleanupUnusedCatalogs: true };
		const warnings = deprecationWarnings(authored, authored);
		expect(warnings).toHaveLength(2);
		expect(warnings[0]).toContain("`dedupePeers`");
		expect(warnings[1]).toContain("`cleanupUnusedCatalogs`");
	});

	it("does not repeat a setting that was converted", () => {
		const authored = { auditLevel: "high" };
		expect(deprecationWarnings(authored, {})).toEqual([]);
	});

	it("does not warn about a value the kit lists as unreported", () => {
		expect(deprecationWarnings({ dedupePeerDependents: false }, { dedupePeerDependents: false })).toEqual([]);
		expect(deprecationWarnings({ dedupePeerDependents: true }, { dedupePeerDependents: true })).toHaveLength(1);
	});

	it("judges a wrapped field by its inner value", () => {
		const unreported = { dedupePeerDependents: { value: false, enforcement: "warn" } };
		expect(deprecationWarnings(unreported, unreported)).toEqual([]);
		const reported = { dedupePeerDependents: { value: true, enforcement: "warn" } };
		expect(deprecationWarnings(reported, reported)).toHaveLength(1);
	});

	it("says nothing about a setting that is not deprecated", () => {
		const authored = { strictPeerDependencies: true, audit: { level: "high" } };
		expect(deprecationWarnings(authored, authored)).toEqual([]);
	});

	it("adds only the peerDependencyRules lines for the parts the author used", () => {
		const head = `\`peerDependencyRules\` is deprecated in pnpm 12 and not read by pnpm 13: ${adviceFor("peerDependencyRules")}.`;
		const only = (rules: Record<string, unknown>) => {
			const authored = { peerDependencyRules: rules };
			return deprecationWarnings(authored, authored);
		};
		expect(only({ allowedVersions: { "a>b": "1" } })).toEqual([`${head} ${PEER_TAIL.allowedVersions}`]);
		expect(only({ allowedVersionsFromCatalogs: { catalog: "c", peer: "p" } })).toEqual([
			`${head} ${PEER_TAIL.allowedVersions}`,
		]);
		expect(only({ allowAny: ["react"] })).toEqual([`${head} ${PEER_TAIL.allowAny}`]);
		expect(only({ ignoreMissing: ["react"] })).toEqual([`${head} ${PEER_TAIL.ignoreMissing}`]);
		expect(only({})).toEqual([head]);
	});

	it("says the allowedVersions sentence once when both of its parts are used", () => {
		const head = `\`peerDependencyRules\` is deprecated in pnpm 12 and not read by pnpm 13: ${adviceFor("peerDependencyRules")}.`;
		const authored = {
			peerDependencyRules: {
				allowedVersions: { "a>b": "1" },
				allowedVersionsFromCatalogs: { catalog: "c", peer: "p" },
			},
		};
		expect(deprecationWarnings(authored, authored)).toEqual([`${head} ${PEER_TAIL.allowedVersions}`]);
	});

	it("adds no sentence for a part that is empty", () => {
		const head = `\`peerDependencyRules\` is deprecated in pnpm 12 and not read by pnpm 13: ${adviceFor("peerDependencyRules")}.`;
		const authored = { peerDependencyRules: { allowAny: [], allowedVersions: {}, ignoreMissing: [] } };
		expect(deprecationWarnings(authored, authored)).toEqual([head]);
	});

	it("prints all three peerDependencyRules lines in one warning", () => {
		const authored = {
			peerDependencyRules: { value: { allowedVersions: { "a>b": "1" }, allowAny: ["x"], ignoreMissing: ["y"] } },
		};
		const [warning, ...rest] = deprecationWarnings(authored, authored);
		expect(rest).toEqual([]);
		expect(warning).toBe(
			`\`peerDependencyRules\` is deprecated in pnpm 12 and not read by pnpm 13: ${adviceFor("peerDependencyRules")}. ${PEER_TAIL.allowedVersions} ${PEER_TAIL.allowAny} ${PEER_TAIL.ignoreMissing}`,
		);
	});
});

describe("freeze warnings", () => {
	it("gives the converted warning and no kept warning for a converted setting", () => {
		expect(warningsOf({ auditLevel: "high" })).toEqual([
			"`auditLevel` is deprecated in pnpm 12 and not read by pnpm 13; it was converted to `audit.level`.",
		]);
	});

	it("gives one warning, the removed one, for sideEffectsCacheReadonly: false", () => {
		expect(warningsOf({ sideEffectsCacheReadonly: false })).toEqual([
			"`sideEffectsCacheReadonly` is deprecated in pnpm 12 and not read by pnpm 13; it was removed because its value is what pnpm does without it.",
		]);
	});

	it("warns about a kept setting after the converted ones", () => {
		const warnings = warningsOf({ ignoredOptionalDependencies: ["a"], auditLevel: "high" });
		expect(warnings).toHaveLength(2);
		expect(warnings[0]).toContain("it was converted to `audit.level`");
		expect(warnings[1]).toContain("`ignoredOptionalDependencies` is deprecated");
	});

	it("does not warn about overrides written as { rules, unused }", () => {
		expect(warningsOf({ overrides: { rules: { a: "1" }, unused: "warn" } })).toEqual([]);
	});

	it("does not warn about a catalog written as { entries, unused }", () => {
		expect(warningsOf({ catalog: { entries: { a: "^1" }, unused: "prune" } })).toEqual([]);
	});

	it("warns about warnUnusedOverrides and catalogPrune when they are written as settings", () => {
		const warnings = warningsOf({ warnUnusedOverrides: true, catalogPrune: true });
		expect(warnings).toHaveLength(2);
		expect(warnings[0]).toContain("`warnUnusedOverrides`");
		expect(warnings[1]).toContain("`catalogPrune`");
	});

	it("does not warn about dedupePeerDependents: false", () => {
		expect(warningsOf({ dedupePeerDependents: false })).toEqual([]);
	});

	it("warns once about peerDependencyRules, kept as authored", () => {
		const out = Effect.runSync(
			freeze({ name: "@test/cfg", catalogs: {}, peerDependencyRules: { allowAny: ["react"] } } as never),
		);
		expect(out.warnings).toHaveLength(1);
		expect(out.warnings[0]).toContain("`peerDependencyRules` is deprecated");
		expect(out.base.peerDependencyRules).toEqual({ allowAny: ["react"] });
	});
});
