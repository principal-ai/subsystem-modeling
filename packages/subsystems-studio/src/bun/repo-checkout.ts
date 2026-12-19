/**
 * A repository's local checkout and its state: where a PURL is cloned, which
 * commit is checked out, and a fingerprint of uncommitted changes.
 *
 * These lived in the Graphify cache module, which they outlasted: package
 * layers, proposals, augmentations and audit staleness all key on them.
 */
import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { parsePurl } from "@principal-ai/alexandria-core-library";
import { resolveRepoRootFromAlexandria } from "./alexandria";
import { gitStdout } from "./git-repo";
import { purlRepoKey } from "./subsystem-model-store";

/** Cap per untracked file when folding bytes into the dirty fingerprint. */
const UNTRACKED_HASH_MAX_BYTES = 1_048_576;

/** Git probe results are stable for the current tree; short TTL collapses
 * repeated HEAD/dirty reads (per purl × per pass) into one git call. */
const GIT_PROBE_TTL_MS = 2000;

interface GitProbe {
	at: number;
	headSha: string | null;
	dirtyHash: string | null;
}

const gitProbeCache = new Map<string, GitProbe>();

export function clearGitProbeCache(): void {
	gitProbeCache.clear();
}

/** Filesystem-safe directory name for a purl repo key. */
export function sanitizePurlDirName(purlKey: string): string {
	const stripped = purlKey.replace(/^pkg:/i, "");
	const cleaned = stripped
		.replace(/[^a-zA-Z0-9._-]+/g, "-")
		.replace(/-+/g, "-")
		.replace(/^-|-$/g, "")
		.toLowerCase();
	return cleaned || "unknown";
}

/** Slot folder: clean `headSha`, or `headSha+dirtyHash` when dirty. */
export function cacheSlotKey(headSha: string, dirtyHash: string | null): string {
	return dirtyHash ? `${headSha}+${dirtyHash}` : headSha;
}

function computeDirtyHash(
	status: string,
	diff: string,
	untrackedRaw: string,
	repoRoot: string,
): string {
	const hasher = createHash("sha256");
	hasher.update("status\0");
	hasher.update(status);
	hasher.update("\0diff\0");
	hasher.update(diff);

	hasher.update("\0untracked\0");
	if (untrackedRaw) {
		const paths = untrackedRaw.split("\0").filter(Boolean);
		paths.sort();
		for (const rel of paths) {
			hasher.update(rel);
			hasher.update("\0");
			const abs = join(repoRoot, rel);
			try {
				const st = statSync(abs);
				if (!st.isFile()) {
					hasher.update(`dir:${st.size}\0`);
					continue;
				}
				hasher.update(`size:${st.size}\0`);
				if (st.size <= UNTRACKED_HASH_MAX_BYTES) {
					hasher.update(readFileSync(abs));
				} else {
					hasher.update(`mtime:${Math.floor(st.mtimeMs)}\0`);
				}
			} catch {
				hasher.update("missing\0");
			}
			hasher.update("\0");
		}
	}

	return hasher.digest("hex").slice(0, 16);
}

async function probeRepoGit(repoRoot: string): Promise<GitProbe> {
	const cached = gitProbeCache.get(repoRoot);
	if (cached && performance.now() - cached.at < GIT_PROBE_TTL_MS) {
		return cached;
	}

	const [headOut, status] = await Promise.all([
		gitStdout(repoRoot, ["rev-parse", "HEAD"]),
		gitStdout(repoRoot, ["status", "--porcelain=v1"]),
	]);
	const headSha = headOut?.trim() || null;

	let dirtyHash: string | null = null;
	if (headSha && status?.trim()) {
		const [diff, untrackedRaw] = await Promise.all([
			gitStdout(repoRoot, ["diff", "HEAD", "--binary"]).then((s) => s ?? ""),
			gitStdout(repoRoot, [
				"ls-files",
				"-z",
				"--others",
				"--exclude-standard",
			]).then((s) => s ?? ""),
		]);
		dirtyHash = computeDirtyHash(status, diff, untrackedRaw, repoRoot);
	}

	const probe: GitProbe = { at: performance.now(), headSha, dirtyHash };
	gitProbeCache.set(repoRoot, probe);
	return probe;
}

export async function gitHeadSha(repoRoot: string): Promise<string | null> {
	return (await probeRepoGit(repoRoot)).headSha;
}

/**
 * Fingerprint of local dirt vs HEAD. Returns null when the tree is clean.
 *
 * Git probe caching: git calls for a given repo are collapsed to one
 * snapshot held for {@link GIT_PROBE_TTL_MS}, so repeated calls (per purl,
 * per pass) never re-run `git diff HEAD --binary` on the host loop.
 */
export async function dirtyFingerprint(repoRoot: string): Promise<string | null> {
	return (await probeRepoGit(repoRoot)).dirtyHash;
}

/**
 * Resolve a purl to a local checkout via Alexandria (`pkg:github/owner/name`).
 * Returns null when the type isn't github or no registered clone exists.
 */
export function resolveRepoRootForPurl(purl: string): string | null {
	const key = purlRepoKey(purl);
	if (!key) return null;
	const parsed = parsePurl(key);
	if (!parsed) return null;
	const type = (parsed.type ?? "").toLowerCase();
	if (type !== "github") return null;
	const owner = parsed.namespace;
	const name = parsed.name;
	if (!owner || !name) return null;
	return resolveRepoRootFromAlexandria(owner, name);
}

/** The checkout a PURL resolves to, at its current commit and local changes. */
export interface CurrentCheckout {
	purlKey: string;
	repoRoot: string;
	headSha: string;
	dirtyHash: string | null;
	/** `headSha`, or `headSha+dirtyHash` when the tree has local changes. */
	slotKey: string;
}

/** Null when the PURL has no local git checkout with a HEAD. */
export async function resolveCurrentCheckout(
	purl: string,
	opts?: { repoRoot?: string },
): Promise<CurrentCheckout | null> {
	const key = purlRepoKey(purl);
	if (!key) return null;
	const repoRoot = opts?.repoRoot?.trim() || resolveRepoRootForPurl(key);
	if (!repoRoot || !existsSync(repoRoot)) return null;
	const headSha = await gitHeadSha(repoRoot);
	if (!headSha) return null;
	const dirtyHash = await dirtyFingerprint(repoRoot);
	return { purlKey: key, repoRoot, headSha, dirtyHash, slotKey: cacheSlotKey(headSha, dirtyHash) };
}
