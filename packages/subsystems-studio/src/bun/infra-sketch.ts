/**
 * Build a C4 sketch from the infrastructure a repo declares.
 *
 * Reads wrangler configs and `terraform show -json` output from local repo
 * checkouts, hands the text to the pure extractors in `subsystems-core`, and
 * shapes the projection into a sketch create input. Everything here is the
 * *configured* side: it never contacts a provider, so every container it
 * proposes carries a `deployment` anchor and nothing about whether it is live.
 */

import { readFile, stat } from "node:fs/promises";
import { isAbsolute, join, normalize, relative, sep } from "node:path";
import {
	extractTerraformManifest,
	extractWranglerManifest,
	infraToC4,
	mergeInfraManifests,
	type InfraManifest,
	type InfraResource,
} from "@principal-ai/subsystems-core";
import type { C4Model } from "@principal-ai/subsystems-react";
import type { C4SketchCreateInput } from "./c4-sketch-store";

/** Wrangler config names looked for at a repo root when none are listed. */
const DEFAULT_WRANGLER_FILES = ["wrangler.jsonc", "wrangler.json"] as const;

/** One repo checkout to read infrastructure from. */
export interface InfraSketchRepo {
	/** Absolute path of the checkout. */
	path: string;
	/** Repo key recorded on the sketch, e.g. `pkg:github/owner/name`. */
	repoKey?: string;
	/**
	 * Repo-relative wrangler config paths. Omit to look for `wrangler.jsonc` /
	 * `wrangler.json` at the repo root. `wrangler.toml` is not read.
	 */
	wrangler?: string[];
	/**
	 * Repo-relative paths of saved `terraform show -json` output. Never
	 * auto-detected: Studio does not run terraform.
	 */
	terraform?: string[];
}

export interface InfraSketchInput {
	repos: InfraSketchRepo[];
	title?: string;
	/** Label of the system frame. Defaults to the title. */
	systemLabel?: string;
	author?: string;
	description?: string;
	notes?: string;
}

export type InfraSketchResult =
	| {
			ok: true;
			input: C4SketchCreateInput;
			manifest: InfraManifest;
			/** Repo-relative files that were read, as `<repo path>/<file>`. */
			filesRead: string[];
	  }
	| { ok: false; error: string };

function isStringArray(value: unknown): value is string[] {
	return Array.isArray(value) && value.every((v) => typeof v === "string");
}

async function isFile(path: string): Promise<boolean> {
	try {
		return (await stat(path)).isFile();
	} catch {
		return false;
	}
}

/** Resolve a repo-relative path, refusing anything that escapes the repo. */
function resolveInRepo(repoPath: string, file: string): string | null {
	if (isAbsolute(file)) return null;
	const resolved = normalize(join(repoPath, file));
	const rel = relative(repoPath, resolved);
	if (rel === "" || rel.startsWith("..") || isAbsolute(rel)) return null;
	return resolved;
}

function slug(text: string): string {
	return text
		.toLowerCase()
		.replace(/[^a-z0-9]+/g, "-")
		.replace(/^-+|-+$/g, "");
}

/**
 * A one-line responsibility for a declared resource, built only from what the
 * config states. C4 asks every element for a description; a config cannot say
 * what a Worker is *for*, so this says what was declared and leaves the rest
 * to whoever reviews the sketch.
 */
function describe(resource: InfraResource, manifest: InfraManifest): string {
	if (resource.resourceType === "worker") {
		const parts: string[] = [];
		const attrs = resource.attributes ?? {};
		if (attrs["main"]) parts.push(`Entry ${attrs["main"]}`);
		if (attrs["assets"]) parts.push("serves static assets");
		if (attrs["crons"]) parts.push(`cron ${attrs["crons"]}`);
		return parts.length > 0 ? `${parts.join("; ")}.` : "";
	}
	const users = manifest.bindings
		.filter((binding) => binding.to === resource.key)
		.map((binding) => {
			const from = manifest.resources.find((r) => r.key === binding.from);
			return `${from?.label ?? binding.from} as env.${binding.binding}`;
		});
	return users.length > 0 ? `Bound by ${users.join(", ")}.` : "";
}

/** Read the declared infrastructure of the given repos into one manifest. */
export async function readInfraManifest(
	repos: readonly InfraSketchRepo[],
): Promise<
	| { ok: true; manifest: InfraManifest; filesRead: string[] }
	| { ok: false; error: string }
> {
	const manifests: InfraManifest[] = [];
	const filesRead: string[] = [];
	for (const [index, repo] of repos.entries()) {
		if (typeof repo?.path !== "string" || !isAbsolute(repo.path)) {
			return { ok: false, error: `repos[${index}].path must be an absolute path` };
		}
		if (repo.wrangler !== undefined && !isStringArray(repo.wrangler)) {
			return { ok: false, error: `repos[${index}].wrangler must be an array of strings` };
		}
		if (repo.terraform !== undefined && !isStringArray(repo.terraform)) {
			return { ok: false, error: `repos[${index}].terraform must be an array of strings` };
		}
		const repoPath = normalize(repo.path);

		let wranglerFiles = repo.wrangler;
		if (!wranglerFiles) {
			wranglerFiles = [];
			for (const candidate of DEFAULT_WRANGLER_FILES) {
				if (await isFile(join(repoPath, candidate))) {
					wranglerFiles.push(candidate);
					break;
				}
			}
		}

		const sources: Array<{ tool: "wrangler" | "terraform"; file: string }> = [
			...wranglerFiles.map((file) => ({ tool: "wrangler" as const, file })),
			...(repo.terraform ?? []).map((file) => ({ tool: "terraform" as const, file })),
		];
		for (const { tool, file } of sources) {
			const absolute = resolveInRepo(repoPath, file);
			if (!absolute) {
				return { ok: false, error: `${file} must be a path inside ${repoPath}` };
			}
			let text: string;
			try {
				text = await readFile(absolute, "utf8");
			} catch {
				return { ok: false, error: `could not read ${absolute}` };
			}
			// Recorded as the repo-relative path, with forward slashes.
			const recorded = relative(repoPath, absolute).split(sep).join("/");
			try {
				manifests.push(
					tool === "wrangler"
						? extractWranglerManifest(text, { file: recorded })
						: extractTerraformManifest(JSON.parse(text), { file: recorded }),
				);
			} catch (err) {
				const reason = err instanceof Error ? err.message : String(err);
				return { ok: false, error: `could not parse ${absolute}: ${reason}` };
			}
			filesRead.push(`${repoPath}/${recorded}`);
		}
	}
	return { ok: true, manifest: mergeInfraManifests(manifests), filesRead };
}

/**
 * Turn the infrastructure declared in some repos into a sketch create input.
 *
 * Fails rather than guessing when nothing is declared, or when two resources
 * would project to the same container id (two KV namespaces both bound as
 * `CACHE`, say) — a sketch cannot hold duplicate ids, and silently dropping one
 * would misdraw the edges.
 */
export async function buildInfraSketch(input: InfraSketchInput): Promise<InfraSketchResult> {
	if (!Array.isArray(input.repos) || input.repos.length === 0) {
		return { ok: false, error: "repos must be a non-empty array" };
	}
	const read = await readInfraManifest(input.repos);
	if (!read.ok) return read;
	const { manifest, filesRead } = read;
	if (manifest.resources.length === 0) {
		return {
			ok: false,
			error:
				filesRead.length === 0
					? "no wrangler.jsonc or wrangler.json found at any repo root, and no files were listed"
					: "the files read declare no infrastructure",
		};
	}

	const projection = infraToC4(manifest);
	const seen = new Set<string>();
	for (const node of projection.nodes) {
		if (seen.has(node.id)) {
			return {
				ok: false,
				error: `two declared resources project to the same container id (${node.id}); author this sketch by hand`,
			};
		}
		seen.add(node.id);
	}

	const byKey = new Map(manifest.resources.map((resource) => [resource.key, resource]));
	const title =
		input.title?.trim() ||
		`Infrastructure: ${manifest.resources
			.filter((r) => r.resourceType === "worker")
			.map((r) => r.label)
			.join(", ") || "declared resources"}`;
	const systemLabel = input.systemLabel?.trim() || title;
	const model: C4Model = {
		view: "container",
		system: { id: `system:${slug(systemLabel) || "infrastructure"}`, label: systemLabel },
		nodes: projection.nodes.map((node) => {
			const description = describe(byKey.get(node.deployment.resourceKey)!, manifest);
			return { ...node, ...(description ? { description } : {}) };
		}),
		edges: projection.edges,
	};

	const repoKeys = input.repos
		.map((repo) => repo.repoKey?.trim())
		.filter((key): key is string => !!key);
	return {
		ok: true,
		manifest,
		filesRead,
		input: {
			title,
			repoKeys,
			model,
			...(input.author ? { author: input.author } : {}),
			description:
				input.description ??
				"Containers proposed from declared infrastructure. Each carries the resource it was declared as; none is confirmed running.",
			...(input.notes ? { notes: input.notes } : {}),
		},
	};
}
