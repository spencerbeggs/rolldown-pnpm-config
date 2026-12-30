import { expectTypeOf } from "vitest";
import type { LocalDirective, PluginConfig } from "../../src/define-plugin.js";

// LocalDirective is exported and all fields optional
expectTypeOf<LocalDirective<string[]>>().toMatchTypeOf<{ value?: string[] }>();

// local.overrides accepts BOTH a raw record and a directive
type Local = NonNullable<PluginConfig["local"]>;
expectTypeOf<{ overrides: Record<string, string> }>().toMatchTypeOf<Local>();
expectTypeOf<{ overrides: LocalDirective<Record<string, string>> }>().toMatchTypeOf<Local>();
expectTypeOf<{ publicHoistPattern: LocalDirective<string[]> }>().toMatchTypeOf<Local>();

// local admits only managed settings: the config's own name is not one
// @ts-expect-error -- `name` is plugin metadata, not a pnpm setting
const _localName: Local = { name: "x" };

// local.catalogs takes a plain package map or a declaration, bare or in a directive
const _localCatalogs: Local[] = [
	{ catalogs: { "acme:local": { esbuild: "^0.28.2" } } },
	{ catalogs: { "acme:local": { packages: { esbuild: "^0.28.2" } } } },
	{ catalogs: { value: { "acme:local": { esbuild: "^0.28.2" } }, strategy: "union" } },
	{ catalogs: { value: { "acme:local": { packages: { esbuild: "^0.28.2" } } }, strategy: "union" } },
];
const _localFamilies: Local = {
	// @ts-expect-error -- families generate overrides at build, which local cannot
	catalogs: { mine: { packages: { a: "1.0.0" }, families: [{ name: "f", members: ["a"] }] } },
};
