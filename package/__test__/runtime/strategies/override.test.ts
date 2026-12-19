import { describe, expect, it } from "vitest";
import { catalogs } from "../../../src/runtime/strategies/catalogs.js";
import { overrides } from "../../../src/runtime/strategies/overrides.js";

const ctx = { rootName: undefined };

describe("catalogs override detection", () => {
	it("emits an override divergence when local differs from silk", () => {
		const r = catalogs({ silk: { a: "1.0.0" } }, { silk: { a: "2.0.0" } }, ctx);
		expect(r.divergences).toHaveLength(1);
		expect(r.divergences[0]).toMatchObject({
			setting: "catalogs.silk.a",
			managedValue: "1.0.0",
			localValue: "2.0.0",
			kind: "override",
		});
	});
	it("no divergence when local matches or is absent", () => {
		expect(catalogs({ silk: { a: "1.0.0" } }, { silk: { a: "1.0.0" } }, ctx).divergences).toEqual([]);
	});
});

describe("overrides strategy", () => {
	it("child wins, emits override divergence on conflict", () => {
		const r = overrides({ "tar@<1": ">=1" }, { "tar@<1": ">=2" }, ctx);
		expect(r.merged).toEqual({ "tar@<1": ">=2" });
		expect(r.divergences[0]).toMatchObject({ setting: "overrides.tar@<1", kind: "override" });
	});

	const managed = { "own>x:prod": "6.0.0" };
	const options = { generated: ["own>x:prod"] };

	it("an untyped local key replaces a generated :prod one and is reported under the local key", () => {
		const r = overrides(managed, { "own>x": "7.0.0" }, ctx, options);
		expect(r.merged).toEqual({ "own>x": "7.0.0" });
		expect(r.divergences).toEqual([
			expect.objectContaining({
				setting: "overrides.own>x",
				managedValue: "6.0.0",
				localValue: "7.0.0",
				kind: "override",
			}),
		]);
	});

	it("reports a local key equal to the generated one once, and one with the same value not at all", () => {
		expect(overrides(managed, { "own>x:prod": "7.0.0" }, ctx, options).divergences).toHaveLength(1);
		expect(overrides(managed, { "own>x": "6.0.0" }, ctx, options)).toEqual({
			merged: { "own>x": "6.0.0" },
			divergences: [],
		});
	});

	it("a ranged local key makes the generated one untyped without a divergence", () => {
		expect(overrides(managed, { "own>x@>=6": "7.0.0" }, ctx, options)).toEqual({
			merged: { "own>x": "6.0.0", "own>x@>=6": "7.0.0" },
			divergences: [],
		});
	});

	it("leaves a hand-written :prod key managed as written", () => {
		expect(overrides(managed, { "own>x": "7.0.0" }, ctx).merged).toEqual({ "own>x:prod": "6.0.0", "own>x": "7.0.0" });
	});
});
