import { describe, expect, it } from "@effect/vitest";
import {
	flattenPatches,
	foldPatches,
	isPatchSection,
	mixedSectionError,
	patchShapeError,
} from "../../src/patches/shape.js";

describe("isPatchSection", () => {
	it("tells a section from a map by its value types", () => {
		expect(isPatchSection({ rules: { "a@1": "p.patch" } })).toBe(true);
		expect(isPatchSection({ unused: "warn" })).toBe(true);
		expect(isPatchSection({ rules: "rules.patch" })).toBe(false);
		expect(isPatchSection({ rules: "rules.patch", unused: "warn" })).toBe(false);
		expect(isPatchSection({ unused: "unused.patch" })).toBe(false);
		expect(isPatchSection({ unused: "ignored" })).toBe(false);
		// A bare `rules:` is null, which counts as absent.
		expect(isPatchSection({ rules: null, unused: "ignore" })).toBe(true);
		expect(isPatchSection({ rules: null })).toBe(false);
		expect(isPatchSection({ "a@1": "p.patch" })).toBe(false);
		expect(isPatchSection(undefined)).toBe(false);
		expect(isPatchSection([])).toBe(false);
	});
});

describe("patchShapeError", () => {
	it("passes a plain map and refuses a section or a per-patch object", () => {
		expect(patchShapeError({ "a@1": "p.patch" })).toBeUndefined();
		expect(patchShapeError({ rules: "rules.patch" })).toBeUndefined();
		expect(patchShapeError({ rules: {} })).toContain("must map each package to a patch path");
		expect(patchShapeError({ "a@1": { path: "p.patch" } })).toContain("per-patch options are not supported");
	});
});

describe("mixedSectionError", () => {
	it("names package entries held beside section keys", () => {
		expect(mixedSectionError({ unused: "ignore", "a@1.0.0": "a.patch" })).toContain(
			'"a@1.0.0" beside `rules` or `unused`',
		);
		expect(mixedSectionError({ rules: { "a@1": "a.patch" }, "b@1": "b.patch" })).toContain('"b@1"');
	});

	it("passes a clean section and a plain map", () => {
		expect(mixedSectionError({ rules: { "a@1": "a.patch" }, unused: "warn" })).toBeUndefined();
		expect(mixedSectionError({ unused: "warn" })).toBeUndefined();
		expect(mixedSectionError({ "a@1": "a.patch" })).toBeUndefined();
		expect(mixedSectionError(undefined)).toBeUndefined();
	});
});

describe("flattenPatches and foldPatches", () => {
	it("reads a null rules as no rules and writes a mapping over it", () => {
		const held = { rules: null, unused: "ignore" };
		expect(flattenPatches(held)).toEqual({});
		expect(foldPatches(held, { "a@1": "a.patch" })).toEqual({ rules: { "a@1": "a.patch" }, unused: "ignore" });
	});

	const section = { rules: { "a@1": { path: "a.patch", unused: "warn" }, "b@1": "b.patch" }, unused: "ignore" };

	it("flattens a section and a map of objects to paths", () => {
		expect(flattenPatches(section)).toEqual({ "a@1": "a.patch", "b@1": "b.patch" });
		expect(flattenPatches({ "a@1": { path: "a.patch", fixes: ["x"] } })).toEqual({ "a@1": "a.patch" });
	});

	it("returns the original when nothing changed", () => {
		expect(foldPatches(section, flattenPatches(section))).toBe(section);
	});

	it("keeps an entry's options under a new path and adds a plain path", () => {
		expect(foldPatches(section, { "a@1": "new.patch", "b@1": "b.patch", "c@1": "c.patch" })).toEqual({
			rules: { "a@1": { path: "new.patch", unused: "warn" }, "b@1": "b.patch", "c@1": "c.patch" },
			unused: "ignore",
		});
	});

	it("gives a section without rules a rules mapping and keeps a flat map flat", () => {
		expect(foldPatches({ unused: "warn" }, { "a@1": "a.patch" })).toEqual({
			rules: { "a@1": "a.patch" },
			unused: "warn",
		});
		expect(foldPatches({ "a@1": { path: "a.patch", fixes: ["x"] } }, { "a@1": "a.patch", "b@1": "b.patch" })).toEqual({
			"a@1": { path: "a.patch", fixes: ["x"] },
			"b@1": "b.patch",
		});
	});
});
