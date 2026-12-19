import { OverrideKey } from "@effected/pnpm";
import { Option, Result } from "effect";
import { describe, expect, it } from "vitest";
import { parseOverrideKey, yieldGenerated } from "../../src/runtime/override-keys.js";

/** The kit's reading of a key, in the runtime parser's shape. */
const kitReading = (key: string) => {
	const parsed = OverrideKey.parseResult(key);
	if (Result.isFailure(parsed)) return undefined;
	const { parent, target } = parsed.success;
	const segment = (s: typeof target) => ({ name: s.name, range: Option.getOrUndefined(s.range) });
	return {
		parent: Option.isSome(parent) ? segment(parent.value) : undefined,
		target: segment(target),
		depType: target.depType,
	};
};

describe("parseOverrideKey", () => {
	it.each([
		"a",
		"@s/a",
		"a@1",
		"@s/a@^1.2.3",
		"a@",
		"a>b",
		"@s/a>@s/b",
		"@s/a@1>@s/b@2",
		"a@>=1 <2>b@^3",
		"a@>=1>b",
		"a@>1>b",
		"a@1 || >2>b@>=3 || 5",
		"a@1 ||>2>b",
		"@effected/*>effect",
		"*>effect",
		"own-*@^1>effect@>=4:prod",
		"a:prod",
		"a>b:prod",
		"a>b:peer",
		"a>b:optional",
		"a>b@^1:prod",
		"@s/a>@s/b@>=1 <2:peer",
		" a > b ",
		" a>b:prod ",
		"a @1>b",
		// Keys pnpm refuses.
		"",
		">",
		"a>",
		">b",
		"a>b>c",
		"a>b@",
		"a@>b",
		"a:prod>b",
		"a>b@npm:c@1",
		"a>b@:prod",
		"a@:peer",
		"a@:prod",
		"a>b:dev",
		"@s>b",
		"a b>c",
		"a>@s/b/c",
	])("reads %j as the kit does", (key) => {
		expect(parseOverrideKey(key)).toEqual(kitReading(key));
	});

	it("covers both readable and refused keys", () => {
		expect(parseOverrideKey("a@>=1 <2>b@^3")).toEqual({
			parent: { name: "a", range: ">=1 <2" },
			target: { name: "b", range: "^3" },
			depType: undefined,
		});
		expect(parseOverrideKey("a>b>c")).toBeUndefined();
	});
});

describe("yieldGenerated", () => {
	const managed = { "own>x:prod": "6.0.0", "tar@<1": ">=1" };
	const generated = ["own>x:prod"];

	it.each([
		["an untyped key on the same edge", "own>x"],
		["a :prod key on the same edge", "own>x:prod"],
		["the same edge spelled with spaces", " own> x "],
	])("drops the generated key for %s", (_, key) => {
		const out = yieldGenerated(managed, { [key]: "7.0.0" }, generated);
		expect(out.managed).toEqual({ "tar@<1": ">=1" });
		expect(out.replaced).toEqual([{ key, managedValue: "6.0.0" }]);
	});

	it.each(["own>x@>=6", "own@1>x"])("makes the generated key untyped for %s", (key) => {
		const out = yieldGenerated(managed, { [key]: "7.0.0" }, generated);
		expect(out).toEqual({ managed: { "own>x": "6.0.0", "tar@<1": ">=1" }, replaced: [] });
	});

	it.each(["own>x:peer", "own>x:optional", "own>x@>=6:prod", "other>x", "x", "own>x>y", "own>x@npm:y@1"])(
		"keeps the generated key as it is for %s",
		(key) => {
			expect(yieldGenerated(managed, { [key]: "7.0.0" }, generated)).toEqual({ managed, replaced: [] });
		},
	);

	it("leaves a :prod key that was not generated", () => {
		expect(yieldGenerated(managed, { "own>x": "7.0.0" }, [])).toEqual({ managed, replaced: [] });
	});

	it("drops a generated key the build already made untyped", () => {
		const out = yieldGenerated({ "own>x": "6.0.0" }, { "own>x:prod": "7.0.0" }, ["own>x"]);
		expect(out.managed).toEqual({});
	});
});
