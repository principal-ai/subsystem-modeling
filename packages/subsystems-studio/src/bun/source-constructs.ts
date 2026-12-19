/**
 * The declarations of a checkout, read from its source alone.
 *
 * WHY NOT A GRAPH. The construct timeline used to run `graphify extract` on
 * every commit only to learn which declarations to look at, then parsed each
 * file anyway to verify them. The parse already lists every declaration, so
 * the list now comes from it: no external tool, and a file whose blob did not
 * change between two commits is not parsed again.
 *
 * WHAT COUNTS. Functions, classes, types, methods and modules, at most one
 * level inside another declaration. Local variables and fields are left out:
 * they are most of a parse and say little about a codebase's shape.
 */
import { execFile } from "node:child_process";
import { promises as fs } from "node:fs";
import { basename } from "node:path";
import { promisify } from "node:util";
import type { SourceConstruct } from "../shared/contract";
import { parseDeclarations, safeSource } from "../../../subsystems-core/src/audit/verify/declarations";
import { grammarFile } from "../../../subsystems-core/src/audit/verify/grammar";

const run = promisify(execFile);
const SKIPPED = new Set(["variable", "field", "unknown"]);
const MAX_DEPTH = 2;

type Row = Omit<SourceConstruct, "purl" | "repoKey" | "verification"> & { status: SourceConstruct["verification"]["status"]; evidence: string };

/** Rows of one file, kept by blob so an unchanged file is parsed once. */
export type SourceConstructCache = Map<string, Row[]>;

export interface SourceConstructInventory {
	constructs: SourceConstruct[];
	coverage: Record<SourceConstruct["verification"]["status"], number>;
	/** Tracked files with a bundled parser, and tracked files without one. */
	files: { parsed: number; other: number };
}

async function fileRows(root: string, file: string): Promise<Row[]> {
	const row = (symbol: string, status: Row["status"], evidence: string, extra: Partial<Row> = {}): Row => ({
		id: `${file}\0${symbol}`, name: symbol, symbol, construct: "unknown", file, packageRelativeFile: file,
		graphNodeIds: [], models: [], status, evidence, ...extra,
	});
	let declarations;
	try {
		declarations = (await parseDeclarations(file, await safeSource(root, file)))?.declarations ?? [];
	} catch {
		// Do not reflect source text, paths outside the repo, or parser internals.
		return [row(basename(file), "error", "Could not read or initialize the parser for this source file.")];
	}
	const kept = declarations.filter((d) => !SKIPPED.has(d.construct) && d.symbol.split(".").length <= MAX_DEPTH);
	const counts = new Map<string, number>();
	for (const d of kept) counts.set(d.symbol, (counts.get(d.symbol) ?? 0) + 1);
	return kept.map((d) => {
		const duplicate = counts.get(d.symbol)! > 1;
		if (duplicate || d.hasError) {
			return row(d.symbol, "unresolved",
				duplicate ? "Multiple declarations share this file and qualified name." : "The declaration contains a source parse error.",
				{ id: `${file}\0${d.symbol}\0L${d.startLine}`, construct: d.construct, graphStartLine: d.startLine });
		}
		return row(d.symbol, "verified", "Parsed qualified name, declaration kind and source span verified.", {
			construct: d.construct,
			span: { startLine: d.startLine, endLine: d.endLine, contentHash: d.contentHash },
		});
	});
}

/** Every tracked file of the checkout that has a parser, as construct rows. */
export async function listSourceConstructs(input: {
	repoRoot: string;
	purl: string;
	signal?: AbortSignal;
	/** Pass the same map for successive commits of one repository. */
	cache?: SourceConstructCache;
}): Promise<SourceConstructInventory> {
	const root = await fs.realpath(input.repoRoot);
	const checkedAt = new Date().toISOString();
	const { stdout } = await run("git", ["-C", root, "ls-files", "-s", "-z", "--"], { maxBuffer: 1 << 28, signal: input.signal });
	const cache = input.cache ?? new Map<string, Row[]>();
	const seen = new Set<string>();
	const constructs: SourceConstruct[] = [];
	const files = { parsed: 0, other: 0 };
	let scanned = 0;
	for (const entry of stdout.split("\0")) {
		if (!entry) continue;
		const tab = entry.indexOf("\t");
		const [mode, blob] = entry.slice(0, tab).split(" ");
		const file = entry.slice(tab + 1);
		// Submodules and symlinks are not source files of this repository.
		if (mode === "160000" || mode === "120000" || !grammarFile(file)) { files.other++; continue; }
		files.parsed++;
		const key = `${blob}\0${file}`;
		seen.add(key);
		let rows = cache.get(key);
		if (!rows) {
			input.signal?.throwIfAborted();
			// Parsing is synchronous CPU; hop off the event loop periodically so
			// the host keeps answering RPC (including the progress poll).
			if (++scanned % 25 === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
			rows = await fileRows(root, file);
			cache.set(key, rows);
		}
		for (const { status, evidence, ...rest } of rows) {
			constructs.push({ ...rest, purl: input.purl, repoKey: input.purl, verification: { status, evidence, checkedAt } });
		}
	}
	// Only the current tree is worth keeping: the next commit differs by a few files.
	for (const key of cache.keys()) if (!seen.has(key)) cache.delete(key);
	constructs.sort((a, b) => a.file.localeCompare(b.file) ||
		(a.span?.startLine ?? a.graphStartLine ?? 0) - (b.span?.startLine ?? b.graphStartLine ?? 0) || a.symbol.localeCompare(b.symbol));
	const coverage = { verified: 0, unresolved: 0, unsupported: 0, error: 0 };
	for (const row of constructs) coverage[row.verification.status]++;
	return { constructs, coverage, files };
}
