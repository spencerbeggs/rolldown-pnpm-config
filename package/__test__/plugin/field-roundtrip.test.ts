import { describe, expect, it } from "@effect/vitest";
import { Effect } from "effect";
import { freeze } from "../../src/plugin/freeze.js";
import type { ManagedField } from "../../src/registry.js";
import { FIELD_REGISTRY, MANAGED_FIELDS, prefilledOf } from "../../src/registry.js";
import { FIELD_SAMPLES } from "./fixtures/field-samples.js";

/** The managed fields `freeze` stores under their successors instead of shipping them. */
const CONVERTED: ReadonlySet<string> = new Set([
	"auditConfig",
	"auditLevel",
	"sideEffectsCacheReadonly",
	"updateConfig",
]);

describe("every managed field freezes to the value pnpm reads", () => {
	// `catalog` is not a roundtrip field: freeze folds it into `catalogs.default`.
	it("has a sample for every managed field but catalogs and catalog, and none for anything else", () => {
		expect(Object.keys(FIELD_SAMPLES).sort()).toEqual(
			MANAGED_FIELDS.filter((f) => f !== "catalogs" && f !== "catalog").sort(),
		);
	});

	it.effect("converts exactly the fields in CONVERTED", () =>
		Effect.gen(function* () {
			const converted: string[] = [];
			for (const [field, { input }] of Object.entries(FIELD_SAMPLES)) {
				const out = yield* freeze({ name: "@test/cfg", catalogs: {}, [field]: input } as never);
				if (!Object.hasOwn(out.base, field)) converted.push(field);
			}
			expect(converted.sort()).toEqual([...CONVERTED].sort());
		}),
	);

	for (const [field, { input, expected }] of Object.entries(FIELD_SAMPLES)) {
		it.effect(`${field}: ships the canonical value with its policy`, () =>
			Effect.gen(function* () {
				const out = yield* freeze({ name: "@test/cfg", catalogs: {}, [field]: input } as never);
				// A deprecated setting pnpm 13 does not read is stored under its successor
				// (deprecations.test.ts), so it ships no field of its own.
				if (CONVERTED.has(field)) {
					expect(out.base).not.toHaveProperty(field);
					expect(out.manifest).not.toHaveProperty(field);
					return;
				}
				expect(out.base[field]).toEqual(expected);
				const policy = FIELD_REGISTRY[field as ManagedField];
				expect(out.manifest[field]).toMatchObject({ strategy: policy.strategy, enforcement: policy.enforcement });
				expect(out.manifest[field]?.options?.prefilled).toEqual(prefilledOf(field as ManagedField));
			}),
		);
	}
});
