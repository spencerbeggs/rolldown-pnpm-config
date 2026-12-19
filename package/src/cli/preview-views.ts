import type { BlockOf } from "@effected/cli-kit";
import { PnpmWorkspaceFile } from "@effected/pnpm";
import type { PnpmMajor } from "@effected/pnpm/settings";
import { WORKSPACE_FIELDS } from "../registry.js";
import type { Manifest } from "../runtime/types.js";
import { buildDiff } from "./diff/build.js";
import { renderExportDiff } from "./diff/render.js";
import type { DiffMeta } from "./diff/types.js";
import { effectiveManaged, vanillaManaged } from "./effective.js";
import { composeFile, localDiffKeys, modernizeParsed, writtenKeys } from "./modernize-file.js";
import { flattenFilePatches, foldFilePatches } from "./patch-view.js";
import { renderSimulated } from "./simulated-view.js";

/** The three preview views, each a `Lines` block. @internal */
export interface PreviewViews {
	readonly changes: BlockOf<"Lines">;
	readonly full: BlockOf<"Lines">;
	readonly simulated: BlockOf<"Lines">;
}

/**
 * Build the three preview views as `Doc` blocks: Changes (parsed→merged diff,
 * with local + preserve + excludeByRepo), Full (same tree, full verbosity), and
 * Simulated (the fresh-consumer output rendered as a plain calculated file — not
 * a diff — with per-field merge/overwrite + enforcement annotations).
 *
 * @internal
 */
export function buildPreviewViews(input: {
	managed: Record<string, unknown>;
	local?: Record<string, unknown>;
	parsed: Record<string, unknown>;
	manifest: Manifest;
	rootName: string | undefined;
	/** The pnpm major the repository pins. */
	major: PnpmMajor;
}): PreviewViews {
	const meta: DiffMeta = {
		localKeys: localDiffKeys(input.local),
		managedKeys: WORKSPACE_FIELDS,
	};
	const written = writtenKeys(input.managed, input.local);
	const file = modernizeParsed(input.parsed, written);
	const { view } = flattenFilePatches(file);
	const effective = effectiveManaged(input.managed, input.local, view, input.manifest, input.rootName);
	foldFilePatches(effective, file);
	const merged = composeFile(effective, file, written, input.major);
	const vanilla = vanillaManaged(input.managed, input.manifest, input.rootName);

	const before = PnpmWorkspaceFile.canonicalize(input.parsed) as Record<string, unknown>;
	const changesTree = buildDiff(before, PnpmWorkspaceFile.canonicalize(merged) as Record<string, unknown>, meta);

	return {
		changes: renderExportDiff(changesTree, { full: false }),
		full: renderExportDiff(changesTree, { full: true }),
		// Not a diff: the calculated fresh-consumer file with rule annotations.
		simulated: renderSimulated(vanilla, input.manifest),
	};
}
