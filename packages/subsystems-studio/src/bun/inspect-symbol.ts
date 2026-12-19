/**
 * Host-side symbol inspection: find where one symbol referenced by a
 * declaration is declared in its repository, and return the declaration as the
 * source writes it, or the candidate files when more than one declares it.
 *
 * WHY FROM THE CHECKOUT. This used to look the name up in a cached Graphify
 * graph, so a repository with no graph, or a stale one, had no answer. The
 * checkout always has one: `git grep` lists the tracked files that mention the
 * name, and a tree-sitter parse of each says whether it declares it.
 *
 * Display-only: nothing here writes to the model.
 */

import { promises as fs } from "node:fs";
import { declarationForSymbol, safeSource } from "../../../subsystems-core/src/audit/verify/declarations";
import { findSymbolFiles } from "../../../subsystems-core/src/audit/verify/source-relocate";
import type {
	SymbolInspection,
	SymbolInspectionSource,
} from "@principal-ai/subsystems-react";
import { resolveRepoRootForPurl } from "./graphify-store";
import { purlRepoKey } from "./subsystem-model-store";

/** Lines of one declaration shown in the card. A longer one is cut here. */
const MAX_DECLARATION_LINES = 200;
/** Candidate files listed when a name is declared in several. */
const MAX_CANDIDATES = 8;

export async function inspectSubsystemSymbol(input: {
	purl: string;
	file?: string;
	symbol: string;
	/** A Graphify node id from an older stored reference. No longer consulted. */
	nodeId?: string;
}): Promise<SymbolInspection> {
	const symbol = input.symbol.trim();
	const purlKey = purlRepoKey(input.purl) ?? input.purl.trim();
	const empty: SymbolInspection = {
		symbol,
		purl: purlKey || input.purl,
		resolution: "missing",
	};
	if (!purlKey || !symbol) {
		return { ...empty, reason: "missing purl or symbol" };
	}

	const repoRoot = resolveRepoRootForPurl(purlKey);
	if (!repoRoot) return { ...empty, reason: "no local checkout for this repo" };

	// Never anchor to the *referencing* component's file: that is a different
	// symbol's file. The whole checkout is searched for the name.
	const files = await findSymbolFiles({ repoRoot, symbol });
	if (files === null) {
		return {
			...empty,
			reason: "this name is in too many files of the checkout to look for a declaration",
		};
	}
	if (files.length === 0) {
		return { ...empty, reason: "not declared in this repository's checkout" };
	}
	if (files.length > 1) {
		return {
			symbol,
			purl: purlKey,
			resolution: "ambiguous",
			candidates: files.slice(0, MAX_CANDIDATES).map((found) => ({
				nodeId: found.nodeId,
				label: found.label,
				sourceFile: found.file,
			})),
			reason: "multiple definitions match",
		};
	}

	const found = files[0]!;
	let source: SymbolInspectionSource | undefined;
	let startLine: number | undefined;
	try {
		const declaration = await declarationForSymbol({ repoRoot, file: found.file, symbol });
		if (declaration) {
			startLine = declaration.startLine;
			const lines = (await safeSource(await fs.realpath(repoRoot), found.file)).split(/\r?\n/);
			const end = Math.min(declaration.endLine, declaration.startLine + MAX_DECLARATION_LINES - 1);
			const text = lines.slice(declaration.startLine - 1, end).join("\n").replace(/\s+$/, "");
			if (text) source = { file: found.file, startLine, text };
		}
	} catch {
		/* unreadable: fall through to the status message */
	}

	return {
		symbol,
		purl: purlKey,
		resolution: "resolved",
		node: {
			nodeId: found.nodeId,
			label: found.label,
			sourceFile: found.file,
			...(startLine ? { sourceLocation: `L${startLine}` } : {}),
			fileType: "code",
		},
		...(source ? { source } : { reason: "declaration source not readable" }),
	};
}
