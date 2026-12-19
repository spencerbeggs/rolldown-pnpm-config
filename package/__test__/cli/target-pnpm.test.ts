import { describe, expect, it } from "vitest";
import { targetPnpm } from "../../src/cli/target-pnpm.js";

const pinned = (version: string) => ({ packageManager: { name: "pnpm", version } });

describe("targetPnpm", () => {
	it.each([
		["devEngines object", { devEngines: { packageManager: { name: "pnpm", version: "13.0.0" } } }, 13],
		[
			"devEngines array, the entry named pnpm",
			{
				devEngines: {
					packageManager: [
						{ name: "npm", version: "14.0.0" },
						{ name: "pnpm", version: "12.30.1" },
					],
				},
			},
			12,
		],
		["a later major", { devEngines: { packageManager: { name: "pnpm", version: "14.1.0" } } }, 13],
		["a range, by its lowest major", { devEngines: { packageManager: { name: "pnpm", version: ">=12.28 <14" } } }, 12],
		["a range with only an upper bound", { packageManager: "pnpm@12.0.0", devEngines: pinned("<13") }, 12],
		["an upper bound written first", { devEngines: pinned("<14 >=12") }, 12],
		["the lowest of several ranges", { devEngines: pinned("^13 || ^12") }, 12],
		["ranges that all start at 13", { devEngines: pinned("^14 || >=13.1") }, 13],
		[
			"packageManager when devEngines sets no minimum",
			{ packageManager: "pnpm@13.0.0", devEngines: pinned("<14") },
			13,
		],
		["packageManager when devEngines is a tag", { packageManager: "pnpm@13.0.0", devEngines: pinned("latest") }, 13],
		["packageManager when devEngines allows anything", { packageManager: "pnpm@13.0.0", devEngines: pinned("*") }, 13],
		["a tag alone", { devEngines: pinned("latest") }, 12],
		["a version written with a v", { packageManager: "pnpm@v13.0.0" }, 13],
		[
			"a devEngines range written with a v",
			{ devEngines: pinned(">=v13.0.0 <v14"), packageManager: "pnpm@12.0.0" },
			13,
		],
		["a version that is not one", { devEngines: pinned("next-13") }, 12],
		["a prerelease with a hash", { packageManager: "pnpm@13.0.0-alpha.0+sha512.abc" }, 13],
		["packageManager", { packageManager: "pnpm@12.30.1" }, 12],
		["an older major", { packageManager: "pnpm@11.2.0" }, 12],
		[
			"devEngines over packageManager",
			{ devEngines: { packageManager: { name: "pnpm", version: "12.0.0" } }, packageManager: "pnpm@13.0.0" },
			12,
		],
		[
			"packageManager when devEngines names another manager",
			{ devEngines: { packageManager: { name: "npm", version: "12.0.0" } }, packageManager: "pnpm@13.0.0" },
			13,
		],
		[
			"packageManager when devEngines gives no version",
			{ devEngines: { packageManager: { name: "pnpm" } }, packageManager: "pnpm@13.0.0" },
			13,
		],
		["another package manager", { packageManager: "yarn@13.0.0" }, 12],
		["no pin", { name: "x" }, 12],
		["no manifest", undefined, 12],
	])("reads %s", (_, manifest, major) => {
		expect(targetPnpm(manifest).major).toBe(major);
	});

	it.each([
		["12.23.0", false],
		["12.24.0", true],
		["12.24.0-rc.0", false],
		["12.24", true],
		[">=12.24.0 <14", true],
		["^13 || ^12.24", true],
		["^13 || ^12.2", false],
		["<14", false],
		["13.0.0-alpha.0", true],
	])("says whether %s always reads the nested forms", (version, nestedForms) => {
		expect(targetPnpm({ devEngines: pinned(version) }).nestedForms).toBe(nestedForms);
	});
});
