/**
 * The package graph store — a repo's packages and the dependencies between
 * them, as last read from its manifests.
 *
 * Layout: `~/.principal/package-graphs/<id>.json`. Unlike a C4 sketch nothing
 * here is authored: the model is derived from `package.json` files by whoever
 * scanned the repo (today the CLI), and the record keeps where it came from —
 * `repoPath`, `repoKey`, `scannedAt` — so it can be read again.
 *
 * A repo has one graph. Saving a scan of a repo that already has a record
 * replaces that record's model and keeps its id, so open tabs follow a rescan
 * instead of the list growing a copy per scan.
 */

import { watch, type FSWatcher, promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PackageGraphModel } from "@principal-ai/subsystems-react";
import type { PackageGraphSummary, StoredPackageGraph } from "../shared/contract";

const ROOT = join(homedir(), ".principal", "package-graphs");

const DEPENDENCY_KINDS = new Set(["production", "development", "peer", "optional"]);

export type PackageGraphChange = {
	packageGraphId: string;
	reason: "created" | "updated" | "deleted" | "external";
};

let changeListener: ((change: PackageGraphChange) => void) | null = null;

export function setPackageGraphChangeListener(
	listener: ((change: PackageGraphChange) => void) | null,
): void {
	changeListener = listener;
}

function emitChange(change: PackageGraphChange): void {
	try {
		changeListener?.(change);
	} catch (error) {
		console.warn(
			`[package-graph-store] change listener failed: ${(error as Error).message}`,
		);
	}
}

const recentSelfWrites = new Map<string, number>();
const SELF_WRITE_SUPPRESS_MS = 500;

function noteSelfWrite(id: string): void {
	recentSelfWrites.set(id, Date.now());
}

function wasRecentSelfWrite(id: string): boolean {
	const at = recentSelfWrites.get(id);
	if (at == null) return false;
	if (Date.now() - at < SELF_WRITE_SUPPRESS_MS) return true;
	recentSelfWrites.delete(id);
	return false;
}

let dirWatcher: FSWatcher | null = null;
let watchDebounce: ReturnType<typeof setTimeout> | null = null;
const pendingWatchIds = new Set<string>();

/** Root home for the store; tests override with `PRINCIPAL_PACKAGE_GRAPHS_HOME`. */
function storeRoot(override?: string): string {
	const env = process.env["PRINCIPAL_PACKAGE_GRAPHS_HOME"]?.trim();
	return override ?? (env ? env : ROOT);
}

export interface PackageGraphSaveInput {
	/** Defaults to the model's own title, then the repo's name. */
	title?: string;
	model: PackageGraphModel;
	/** `pkg:github/owner/name` of the repo that was scanned. */
	repoKey?: string;
	/** Absolute path of the working tree that was scanned. */
	repoPath?: string;
	/** When the manifests were read. Defaults to now. */
	scannedAt?: string;
}

export type PackageGraphWriteResult =
	| { ok: true; packageGraph: StoredPackageGraph; created: boolean }
	| { ok: false; error: string };

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

function newId(): string {
	return `pkg-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function safeFileName(id: string): string {
	const safe = id.replace(/[^a-zA-Z0-9._-]/g, "_");
	return `${safe || "package-graph"}.json`;
}

function graphPath(id: string, root?: string): string {
	return join(storeRoot(root), safeFileName(id));
}

/** Absolute path of a package graph's JSON file on disk (for copy-location flows). */
export function packageGraphFilePath(id: string): string {
	return graphPath(id);
}

/**
 * Structural validation. Strict on identity and references — a line to a
 * package that is not in the model cannot be stored — and silent on the
 * optional facts a scan may not have (version, path, repository).
 */
export function validatePackageGraphModel(model: unknown): string[] {
	if (!isRecord(model)) return ["model must be an object"];
	const problems: string[] = [];
	const ids = new Set<string>();
	if (!Array.isArray(model["packages"])) {
		problems.push("model.packages must be an array");
	} else {
		model["packages"].forEach((pkg, index) => {
			const at = `model.packages[${index}]`;
			if (!isRecord(pkg)) {
				problems.push(`${at} must be an object`);
				return;
			}
			const id = text(pkg["id"]);
			if (!id) problems.push(`${at}.id is required`);
			else if (ids.has(id)) problems.push(`${at}.id duplicates ${id}`);
			else ids.add(id);
			if (!text(pkg["name"])) problems.push(`${at}.name is required`);
		});
	}
	if (!Array.isArray(model["dependencies"])) {
		problems.push("model.dependencies must be an array");
	} else {
		model["dependencies"].forEach((dep, index) => {
			const at = `model.dependencies[${index}]`;
			if (!isRecord(dep)) {
				problems.push(`${at} must be an object`);
				return;
			}
			for (const end of ["from", "to"] as const) {
				const id = text(dep[end]);
				if (!id) problems.push(`${at}.${end} is required`);
				else if (!ids.has(id)) problems.push(`${at}.${end} names no package: ${id}`);
			}
			if (typeof dep["kind"] !== "string" || !DEPENDENCY_KINDS.has(dep["kind"])) {
				problems.push(`${at}.kind must be one of ${[...DEPENDENCY_KINDS].join(", ")}`);
			}
		});
	}
	// A broken model reports the first handful; hundreds of lines help nobody.
	return problems.length > 12
		? [...problems.slice(0, 12), `…and ${problems.length - 12} more`]
		: problems;
}

async function readGraph(id: string, root?: string): Promise<StoredPackageGraph | null> {
	try {
		const raw = await fs.readFile(graphPath(id, root), "utf8");
		const parsed = JSON.parse(raw) as StoredPackageGraph;
		if (!parsed || typeof parsed.id !== "string" || !parsed.model) return null;
		if (validatePackageGraphModel(parsed.model).length > 0) return null;
		return parsed;
	} catch {
		return null;
	}
}

async function readAll(root?: string): Promise<StoredPackageGraph[]> {
	let files: string[];
	try {
		files = await fs.readdir(storeRoot(root));
	} catch {
		return [];
	}
	const graphs: StoredPackageGraph[] = [];
	for (const file of files) {
		if (!file.endsWith(".json")) continue;
		const graph = await readGraph(file.slice(0, -5), root);
		if (graph) graphs.push(graph);
	}
	return graphs;
}

async function writeGraph(graph: StoredPackageGraph, root?: string): Promise<void> {
	await fs.mkdir(storeRoot(root), { recursive: true });
	noteSelfWrite(graph.id);
	await fs.writeFile(
		graphPath(graph.id, root),
		`${JSON.stringify(graph, null, "\t")}\n`,
		"utf8",
	);
}

/** Watch external edits to the store directory; returns an idempotent stop function. */
export async function startPackageGraphDirWatcher(): Promise<() => void> {
	if (dirWatcher) return stopPackageGraphDirWatcher;
	const root = storeRoot();
	await fs.mkdir(root, { recursive: true });
	try {
		dirWatcher = watch(root, { persistent: false }, (_event, filename) => {
			if (!filename?.endsWith(".json")) return;
			const id = filename.slice(0, -".json".length);
			if (!id || id.includes("/") || wasRecentSelfWrite(id)) return;
			pendingWatchIds.add(id);
			if (watchDebounce) clearTimeout(watchDebounce);
			watchDebounce = setTimeout(() => {
				const ids = [...pendingWatchIds];
				pendingWatchIds.clear();
				watchDebounce = null;
				for (const pending of ids) emitChange({ packageGraphId: pending, reason: "external" });
			}, 120);
		});
		dirWatcher.on("error", (error) => {
			console.warn(`[package-graph-store] dir watch error: ${(error as Error).message}`);
		});
	} catch (error) {
		console.warn(
			`[package-graph-store] could not watch ${root}: ${(error as Error).message}`,
		);
		dirWatcher = null;
	}
	return stopPackageGraphDirWatcher;
}

export function stopPackageGraphDirWatcher(): void {
	if (watchDebounce) {
		clearTimeout(watchDebounce);
		watchDebounce = null;
	}
	pendingWatchIds.clear();
	dirWatcher?.close();
	dirWatcher = null;
}

export function packageGraphSummary(graph: StoredPackageGraph): PackageGraphSummary {
	const { packages, dependencies } = graph.model;
	const externals = packages.filter((pkg) => pkg.external).length;
	return {
		id: graph.id,
		title: graph.title,
		...(graph.repoKey ? { repoKey: graph.repoKey } : {}),
		...(graph.repoPath ? { repoPath: graph.repoPath } : {}),
		scannedAt: graph.scannedAt,
		createdAt: graph.createdAt,
		updatedAt: graph.updatedAt,
		counts: {
			packages: packages.length - externals,
			externals,
			dependencies: dependencies.length,
			drifted: dependencies.filter((dep) => dep.drift).length,
		},
	};
}

export async function getPackageGraph(
	id: string,
	root?: string,
): Promise<StoredPackageGraph | null> {
	return readGraph(id, root);
}

/** List graphs, most recently scanned first, optionally for one repo key. */
export async function listPackageGraphs(
	filter?: { repoKey?: string },
	root?: string,
): Promise<PackageGraphSummary[]> {
	const graphs = await readAll(root);
	return graphs
		.filter((graph) => !filter?.repoKey || graph.repoKey === filter.repoKey)
		.map(packageGraphSummary)
		.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Store a scan. The record for the same repo — matched on `repoPath`, else on
 * `repoKey` — is replaced in place; otherwise a new one is created.
 */
export async function savePackageGraph(
	input: PackageGraphSaveInput,
	root?: string,
): Promise<PackageGraphWriteResult> {
	if (!isRecord(input)) return { ok: false, error: "body must be an object" };
	const problems = validatePackageGraphModel(input.model);
	for (const field of ["title", "repoKey", "repoPath", "scannedAt"] as const) {
		if (input[field] !== undefined && typeof input[field] !== "string") {
			problems.push(`${field} must be a string`);
		}
	}
	const scannedAt = text(input.scannedAt);
	if (scannedAt && Number.isNaN(Date.parse(scannedAt))) {
		problems.push("scannedAt must be an ISO timestamp");
	}
	if (problems.length > 0) return { ok: false, error: problems.join("; ") };

	const repoKey = text(input.repoKey);
	const repoPath = text(input.repoPath);
	const title =
		text(input.title) ??
		text(input.model.title) ??
		repoKey?.split("/").pop() ??
		repoPath?.split("/").filter(Boolean).pop() ??
		"Packages";

	const existing =
		repoPath || repoKey
			? (await readAll(root)).find((graph) =>
					repoPath ? graph.repoPath === repoPath : graph.repoKey === repoKey,
				)
			: undefined;

	const now = new Date().toISOString();
	const packageGraph: StoredPackageGraph = {
		id: existing?.id ?? newId(),
		title,
		...(repoKey ? { repoKey } : {}),
		...(repoPath ? { repoPath } : {}),
		model: input.model,
		scannedAt: scannedAt ?? now,
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
	};
	await writeGraph(packageGraph, root);
	emitChange({ packageGraphId: packageGraph.id, reason: existing ? "updated" : "created" });
	return { ok: true, packageGraph, created: !existing };
}

export async function deletePackageGraph(id: string, root?: string): Promise<boolean> {
	try {
		noteSelfWrite(id);
		await fs.unlink(graphPath(id, root));
		emitChange({ packageGraphId: id, reason: "deleted" });
		return true;
	} catch {
		return false;
	}
}
