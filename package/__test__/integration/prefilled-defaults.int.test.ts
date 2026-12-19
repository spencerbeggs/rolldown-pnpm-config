/**
 * @module-tag int
 */
import { appendFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { PluginConfig } from "../../src/define-plugin.js";
import { createHookWorkspace } from "./utils/hook-workspace.js";

const roots: string[] = [];
afterAll(() => {
	for (const root of roots) rmSync(root, { recursive: true, force: true });
});

/**
 * The boolean settings the project's lockfile records after an install. The project's
 * document is the last one (the first is pnpm itself): YAML on pnpm 12, JSON-style on 13.
 */
async function lockedSettings(
	managed: Partial<PluginConfig>,
	pnpmVersion: string,
	declared = "",
): Promise<Record<string, boolean>> {
	const ws = await createHookWorkspace({ name: "probe", catalogs: {}, ...managed }, {}, pnpmVersion);
	roots.push(ws.root);
	appendFileSync(join(ws.root, "pnpm-workspace.yaml"), declared);
	const { status, output } = ws.install();
	expect(status, output).toBe(0);
	const project = ws.lockfile().split(/^---$/m).at(-1) ?? "";
	return Object.fromEntries(
		[...project.matchAll(/^\s+"?(\w+)"?: (true|false),?$/gm)].map(([, key, value]) => [key, value === "true"]),
	);
}

describe("managed settings over pnpm's pre-filled defaults under a real install", () => {
	it("applies both peer settings on pnpm 12", async () => {
		const settings = await lockedSettings({ dedupePeers: true, autoInstallPeers: false }, "12.30.1");
		expect(settings).toMatchObject({ dedupePeers: true, autoInstallPeers: false });
	}, 180_000);

	it("applies autoInstallPeers on pnpm 13", async () => {
		const settings = await lockedSettings({ autoInstallPeers: false }, "13.0.0-alpha.0");
		expect(settings).toMatchObject({ autoInstallPeers: false });
	}, 180_000);

	it("keeps the default a consumer wrote out", async () => {
		const settings = await lockedSettings({ autoInstallPeers: false }, "12.30.1", "autoInstallPeers: true\n");
		expect(settings).toMatchObject({ autoInstallPeers: true });
	}, 180_000);
});
