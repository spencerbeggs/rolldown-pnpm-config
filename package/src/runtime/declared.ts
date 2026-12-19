import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { PnpmConfig } from "./types.js";

/** Whether a source declares a top-level key (`dedupePeers`) or a section sub-key (`overrides.unused`). */
type HasPath = (path: string) => boolean;

/**
 * What each source a consumer can set a pnpm setting from declares.
 *
 * @internal
 */
export interface Declared {
	readonly workspace: HasPath;
	readonly global: HasPath;
	readonly env: HasPath;
}

/** A section's sub-keys, or `"any"` when they cannot be listed and every one counts as declared. */
type SubKeys = Set<string> | "any";

/**
 * A block mapping key at the start of a line, then the rest of the line: a
 * quoted key without escapes, or a plain one starting with a word character.
 * Only a quoted key may have its value right after the colon.
 */
const KEY_LINE = /^(?:(?:"([^"\\]*)"|'([^']*)')\s*:\s*|(\w.*?)\s*:(?:\s+|$))(.*)$/;
const BLANK_OR_COMMENT = /^\s*(?:#|$)/;
const LIST_ITEM = /^-(?:\s|$)/;
const CLOSING_BRACKET = /^[\]}]\s*(?:#.*)?$/;
const DOCUMENT_START = /^---\s*(?:#.*)?$/;

function readKeyLine(line: string): { key: string; value: string } | undefined {
	const match = KEY_LINE.exec(line);
	const key = match?.[1] ?? match?.[2] ?? match?.[3];
	// Some parsers merge a quoted `<<` too.
	if (key === undefined || key === "<<") return undefined;
	const value = match?.[4] ?? "";
	return { key, value: value.startsWith("#") ? "" : value };
}

/**
 * Find the keys a pnpm settings file declares, from its text alone.
 *
 * @remarks
 * A line scanner, not a YAML parser: the runtime has no dependencies. It never
 * takes a declared key for an undeclared one. A file it cannot be sure about
 * (a flow-style root, a root merge key, an `include`, several documents, an
 * escaped key) is `undefined`, and a section it cannot list (flow style, an
 * anchor, alias, tag or merge key) declares every sub-key.
 *
 * @internal
 */
export function declaredIn(source: string): HasPath | undefined {
	const sections = new Map<string, SubKeys>();
	let section: string | undefined;
	/** The current section's sub-key indent; `undefined` until its first child line. */
	let childIndent: number | undefined;
	/** Whether the current section's value is a block on the following lines. */
	let inBlock = false;

	for (const line of source.replace(/^\uFEFF/, "").split(/\r\n|\r|\n/)) {
		if (BLANK_OR_COMMENT.test(line)) continue;
		const indent = line.search(/[^ ]/);
		if (indent === 0) {
			if (section === undefined && DOCUMENT_START.test(line)) continue;
			// The tail of the current section's value, which can hold no top-level key.
			if (section !== undefined && (LIST_ITEM.test(line) || CLOSING_BRACKET.test(line))) continue;
			const entry = readKeyLine(line);
			if (entry === undefined || entry.key === "include") return undefined;
			section = entry.key;
			childIndent = undefined;
			inBlock = entry.value === "";
			sections.set(section, /^[{&*!]/.test(entry.value) ? "any" : new Set());
			continue;
		}
		if (section === undefined) return undefined;
		const subKeys = sections.get(section);
		if (!inBlock || subKeys === undefined || subKeys === "any") continue;
		childIndent ??= indent;
		if (indent > childIndent) continue;
		const child = line.slice(indent);
		if (indent === childIndent && LIST_ITEM.test(child)) continue;
		const entry = indent === childIndent ? readKeyLine(child) : undefined;
		if (entry === undefined) sections.set(section, "any");
		else subKeys.add(entry.key);
	}

	return (path) => {
		const dot = path.indexOf(".");
		if (dot === -1) return sections.has(path);
		const subKeys = sections.get(path.slice(0, dot));
		return subKeys === "any" || (subKeys?.has(path.slice(dot + 1)) ?? false);
	};
}

/** {@link declaredIn} over a file: a missing file declares nothing, an unreadable one cannot be scanned. */
function declaredInFile(path: string): HasPath | undefined {
	try {
		return declaredIn(readFileSync(path, "utf8"));
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "ENOENT" ? () => false : undefined;
	}
}

/**
 * Whether a `pnpm_config_*` variable sets the path, in the all-lowercase or
 * all-uppercase spelling pnpm reads. A sub-key is also set through its whole
 * section's variable. An empty value is unset.
 */
const declaredInEnv: HasPath = (path) =>
	[path, path.split(".")[0] ?? path].some((name) => {
		const variable = `pnpm_config_${name.replace(/\./g, "_").replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`)}`;
		return Boolean(process.env[variable] || process.env[variable.toUpperCase()]);
	});

/**
 * Read what the consumer declares in `pnpm-workspace.yaml`, pnpm's global
 * `config.yaml` and the environment. `undefined` when the workspace file cannot
 * be scanned or located; a global file that cannot be declares every key.
 *
 * @internal
 */
export function readDeclared(config: PnpmConfig): Declared | undefined {
	const { workspaceDir, lockfileDir, dir, configDir } = config as {
		workspaceDir?: string;
		lockfileDir?: string;
		dir?: string;
		configDir?: string;
	};
	const root = workspaceDir ?? lockfileDir ?? dir;
	const workspace = root === undefined ? undefined : declaredInFile(join(root, "pnpm-workspace.yaml"));
	if (workspace === undefined) return undefined;
	const global = configDir === undefined ? undefined : declaredInFile(join(configDir, "config.yaml"));
	return { workspace, global: global ?? (() => true), env: declaredInEnv };
}
