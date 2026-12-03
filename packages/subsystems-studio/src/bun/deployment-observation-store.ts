/**
 * Deployment observations — what was seen running, keyed by resource.
 *
 * This is the landing place for whatever tooling can look at a live account,
 * and for a hand-entered URL until such tooling exists. It is deliberately
 * separate from the C4 element and sketch stores: an observation is a runtime
 * fact with a timestamp, not architecture, and it goes stale on its own clock.
 *
 * Writes are rebuilt field by field from a fixed list, so an observer cannot
 * persist anything outside the shape — in particular no token, header, or
 * environment value that happened to be on the object it sent.
 *
 * One JSON file: `~/.principal/deployments/observations.json`.
 */

import { promises as fs } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type {
	InfraDeploymentObservation,
	InfraDeploymentStatus,
} from "@principal-ai/subsystems-core";

const ROOT = join(homedir(), ".principal", "deployments");
const FILE = "observations.json";

const STATUSES: readonly InfraDeploymentStatus[] = ["deployed", "not-found", "unknown"];

/**
 * `PRINCIPAL_DEPLOYMENTS_HOME` overrides the real `~/.principal`, so tests
 * redirect writes to a tmpdir (read at call time).
 */
export function deploymentsRoot(override?: string): string {
	if (override) return override;
	const env = process.env["PRINCIPAL_DEPLOYMENTS_HOME"]?.trim();
	return env ? env : ROOT;
}
const storeRoot = deploymentsRoot;

interface ObservationFile {
	version: 1;
	observations: Record<string, InfraDeploymentObservation>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

function str(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** http(s) only — these URLs are handed to the OS to open. */
function httpUrl(value: unknown): string | undefined {
	const text = str(value);
	if (!text) return undefined;
	try {
		const url = new URL(text);
		return url.protocol === "https:" || url.protocol === "http:" ? url.href : undefined;
	} catch {
		return undefined;
	}
}

function isoTime(value: unknown): string | undefined {
	const text = str(value);
	if (!text) return undefined;
	const time = Date.parse(text);
	return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

/**
 * Rebuild one observation from untrusted input, or say why it is unusable.
 *
 * `observedAt` defaults to now and `source` to `authored`, so a person can
 * record a live URL without inventing bookkeeping. A malformed URL or
 * timestamp is an error rather than a silent drop: the caller meant to say
 * something and should hear that it was not understood.
 */
export function parseDeploymentObservation(
	value: unknown,
	now: () => Date = () => new Date(),
): { ok: true; observation: InfraDeploymentObservation } | { ok: false; error: string } {
	if (!isRecord(value)) return { ok: false, error: "observation must be an object" };
	const resourceKey = str(value["resourceKey"]);
	if (!resourceKey) return { ok: false, error: "resourceKey is required" };
	const status = value["status"];
	if (!STATUSES.includes(status as InfraDeploymentStatus)) {
		return { ok: false, error: `status must be one of ${STATUSES.join(", ")}` };
	}

	let liveUrls: string[] | undefined;
	if (value["liveUrls"] !== undefined) {
		if (!Array.isArray(value["liveUrls"])) {
			return { ok: false, error: "liveUrls must be an array of http(s) URLs" };
		}
		liveUrls = [];
		for (const entry of value["liveUrls"]) {
			const url = httpUrl(entry);
			if (!url) return { ok: false, error: `liveUrls contains a value that is not an http(s) URL` };
			liveUrls.push(url);
		}
	}
	let consoleUrl: string | undefined;
	if (value["consoleUrl"] !== undefined) {
		consoleUrl = httpUrl(value["consoleUrl"]);
		if (!consoleUrl) return { ok: false, error: "consoleUrl must be an http(s) URL" };
	}
	let deployedAt: string | undefined;
	if (value["deployedAt"] !== undefined) {
		deployedAt = isoTime(value["deployedAt"]);
		if (!deployedAt) return { ok: false, error: "deployedAt must be an ISO timestamp" };
	}
	let observedAt = now().toISOString();
	if (value["observedAt"] !== undefined) {
		const parsed = isoTime(value["observedAt"]);
		if (!parsed) return { ok: false, error: "observedAt must be an ISO timestamp" };
		observedAt = parsed;
	}

	const resourceId = str(value["resourceId"]);
	const version = str(value["version"]);
	return {
		ok: true,
		observation: {
			resourceKey,
			status: status as InfraDeploymentStatus,
			...(resourceId ? { resourceId } : {}),
			...(liveUrls && liveUrls.length > 0 ? { liveUrls } : {}),
			...(consoleUrl ? { consoleUrl } : {}),
			...(version ? { version } : {}),
			...(deployedAt ? { deployedAt } : {}),
			observedAt,
			source: str(value["source"]) ?? "authored",
		},
	};
}

async function readFile(root?: string): Promise<ObservationFile> {
	try {
		const raw = JSON.parse(await fs.readFile(join(storeRoot(root), FILE), "utf8"));
		if (isRecord(raw) && isRecord(raw["observations"])) {
			return { version: 1, observations: raw["observations"] as ObservationFile["observations"] };
		}
	} catch {
		// Missing or unreadable: an empty store.
	}
	return { version: 1, observations: {} };
}

async function writeFile(file: ObservationFile, root?: string): Promise<void> {
	const dir = storeRoot(root);
	await fs.mkdir(dir, { recursive: true });
	const target = join(dir, FILE);
	const tmp = `${target}.${process.pid}.tmp`;
	await fs.writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, "utf8");
	await fs.rename(tmp, target);
}

/** Observations for the given resource keys, or all of them when none are named. */
export async function listDeploymentObservations(
	resourceKeys?: readonly string[],
	root?: string,
): Promise<InfraDeploymentObservation[]> {
	const { observations } = await readFile(root);
	if (!resourceKeys) return Object.values(observations);
	return resourceKeys.flatMap((key) => (observations[key] ? [observations[key]!] : []));
}

/**
 * Record observations, replacing any earlier one for the same resource. All
 * or nothing: one invalid entry rejects the batch, so a partial write cannot
 * leave the store half-updated from the caller's point of view.
 */
export async function putDeploymentObservations(
	values: unknown,
	root?: string,
): Promise<
	| { ok: true; observations: InfraDeploymentObservation[] }
	| { ok: false; error: string }
> {
	if (!Array.isArray(values) || values.length === 0) {
		return { ok: false, error: "observations must be a non-empty array" };
	}
	const parsed: InfraDeploymentObservation[] = [];
	for (const [index, value] of values.entries()) {
		const result = parseDeploymentObservation(value);
		if (!result.ok) return { ok: false, error: `observations[${index}]: ${result.error}` };
		parsed.push(result.observation);
	}
	const file = await readFile(root);
	for (const observation of parsed) file.observations[observation.resourceKey] = observation;
	await writeFile(file, root);
	return { ok: true, observations: parsed };
}

/** Forget what was observed for one resource. False when nothing was stored. */
export async function deleteDeploymentObservation(
	resourceKey: string,
	root?: string,
): Promise<boolean> {
	const file = await readFile(root);
	if (!(resourceKey in file.observations)) return false;
	delete file.observations[resourceKey];
	await writeFile(file, root);
	return true;
}
