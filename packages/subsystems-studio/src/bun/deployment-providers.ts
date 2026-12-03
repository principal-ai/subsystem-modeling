/**
 * Provider connections — the credentials Studio uses to look at a live
 * account, and the checks it runs with them.
 *
 * Two stores, split by sensitivity:
 *
 *   - the token goes to the OS keychain (`Bun.secrets`) and is never written to
 *     disk by us, never returned over HTTP or RPC, and never logged;
 *   - what is safe to show (which account, when it was connected and last
 *     checked) goes to `~/.principal/deployments/connections.json`.
 *
 * A check turns declared resource keys into observations and writes them to
 * the observation store, which is the only thing the views read. Cloudflare
 * Workers only, for now: other resource types are reported as skipped rather
 * than guessed at.
 */

import { promises as fs } from "node:fs";
import { join } from "node:path";
import type { InfraDeploymentObservation } from "@principal-ai/subsystems-core";
import { DEPLOYMENT_PROVIDERS, type DeploymentProvider } from "../shared/deploymentProviders";
import {
	deploymentsRoot,
	listDeploymentObservations,
	putDeploymentObservations,
} from "./deployment-observation-store";

const KEYCHAIN_SERVICE = "ai.principal.studio.deployments";
const CONNECTIONS_FILE = "connections.json";
const CLOUDFLARE_API = "https://api.cloudflare.com/client/v4";

export {
	DEPLOYMENT_PROVIDERS,
	PROVIDER_SETUP,
	isDeploymentProvider,
	type DeploymentProvider,
} from "../shared/deploymentProviders";

/** What is safe to show about a connection. Never includes the token. */
export interface ProviderStatus {
	provider: DeploymentProvider;
	connected: boolean;
	account?: string;
	accountId?: string;
	connectedAt?: string;
	checkedAt?: string;
	error?: string;
}

interface StoredConnection {
	accountId: string;
	account?: string;
	connectedAt: string;
	checkedAt?: string;
	error?: string;
}

interface ConnectionsFile {
	version: 1;
	connections: Partial<Record<DeploymentProvider, StoredConnection>>;
}

/** The keychain, narrowed to what is used here so tests can substitute it. */
export interface SecretStore {
	get(provider: string): Promise<string | null>;
	set(provider: string, value: string): Promise<void>;
	delete(provider: string): Promise<void>;
}

const keychain: SecretStore = {
	get: (name) => Bun.secrets.get({ service: KEYCHAIN_SERVICE, name }),
	set: (name, value) => Bun.secrets.set({ service: KEYCHAIN_SERVICE, name, value }),
	delete: async (name) => {
		await Bun.secrets.delete({ service: KEYCHAIN_SERVICE, name });
	},
};

export interface ProviderDeps {
	secrets?: SecretStore;
	fetch?: typeof fetch;
	/** Override of the deployments directory (tests). */
	root?: string;
	now?: () => Date;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readConnections(root?: string): Promise<ConnectionsFile> {
	try {
		const raw = JSON.parse(
			await fs.readFile(join(deploymentsRoot(root), CONNECTIONS_FILE), "utf8"),
		);
		if (isRecord(raw) && isRecord(raw["connections"])) {
			return { version: 1, connections: raw["connections"] as ConnectionsFile["connections"] };
		}
	} catch {
		// Missing or unreadable: nothing connected.
	}
	return { version: 1, connections: {} };
}

async function writeConnections(file: ConnectionsFile, root?: string): Promise<void> {
	const dir = deploymentsRoot(root);
	await fs.mkdir(dir, { recursive: true });
	const target = join(dir, CONNECTIONS_FILE);
	const tmp = `${target}.${process.pid}.tmp`;
	await fs.writeFile(tmp, `${JSON.stringify(file, null, 2)}\n`, "utf8");
	await fs.rename(tmp, target);
}

/** Status of every provider Studio can check. */
export async function listProviderStatuses(deps: ProviderDeps = {}): Promise<ProviderStatus[]> {
	const secrets = deps.secrets ?? keychain;
	const { connections } = await readConnections(deps.root);
	const statuses: ProviderStatus[] = [];
	for (const provider of DEPLOYMENT_PROVIDERS) {
		const stored = connections[provider];
		// Connected means both halves exist: metadata without a token (keychain
		// entry removed by hand) is not a connection.
		let hasToken = false;
		try {
			hasToken = !!(stored && (await secrets.get(provider)));
		} catch {
			hasToken = false;
		}
		statuses.push(
			stored && hasToken
				? {
						provider,
						connected: true,
						accountId: stored.accountId,
						...(stored.account ? { account: stored.account } : {}),
						connectedAt: stored.connectedAt,
						...(stored.checkedAt ? { checkedAt: stored.checkedAt } : {}),
						...(stored.error ? { error: stored.error } : {}),
					}
				: { provider, connected: false },
		);
	}
	return statuses;
}

// ── Cloudflare API ──────────────────────────────────────────────────────────

type CloudflareResult<T> =
	| { ok: true; result: T }
	| { ok: false; status: number; code?: number; message: string };

/**
 * One read against the Cloudflare API. Failures come back as values: the
 * caller decides whether "not there" and "could not ask" mean different
 * things. The token only ever travels in the Authorization header.
 */
async function cloudflareGet<T>(
	path: string,
	token: string,
	doFetch: typeof fetch,
): Promise<CloudflareResult<T>> {
	let response: Response;
	try {
		response = await doFetch(`${CLOUDFLARE_API}${path}`, {
			headers: { Authorization: `Bearer ${token}` },
			signal: AbortSignal.timeout(15_000),
		});
	} catch {
		return { ok: false, status: 0, message: "could not reach the Cloudflare API" };
	}
	let body: unknown;
	try {
		body = await response.json();
	} catch {
		return { ok: false, status: response.status, message: `Cloudflare answered ${response.status}` };
	}
	if (response.ok && isRecord(body) && body["success"] === true) {
		return { ok: true, result: body["result"] as T };
	}
	const first =
		isRecord(body) && Array.isArray(body["errors"]) && isRecord(body["errors"][0])
			? body["errors"][0]
			: undefined;
	return {
		ok: false,
		status: response.status,
		...(typeof first?.["code"] === "number" ? { code: first["code"] } : {}),
		message:
			typeof first?.["message"] === "string"
				? first["message"]
				: `Cloudflare answered ${response.status}`,
	};
}

/** Cloudflare API tokens are URL-safe text; anything else was a paste error. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;
const ACCOUNT_ID_SHAPE = /^[a-f0-9]{32}$/;

export type ConnectResult =
	| { ok: true; status: ProviderStatus }
	| {
			ok: false;
			error: string;
			/** Set when the token sees several accounts and one must be chosen. */
			accounts?: Array<{ id: string; name: string }>;
	  };

/**
 * Verify a Cloudflare token and store it.
 *
 * The token is only kept if it can actually do the job: it must resolve to
 * one account and be able to read that account's Workers. A token that cannot
 * is refused with the reason, so a person finds out in the dialog rather than
 * from cards that never light up.
 */
export async function connectCloudflare(
	input: { token?: unknown; accountId?: unknown },
	deps: ProviderDeps = {},
): Promise<ConnectResult> {
	const secrets = deps.secrets ?? keychain;
	const doFetch = deps.fetch ?? fetch;
	const now = deps.now ?? (() => new Date());

	const token = typeof input.token === "string" ? input.token.trim() : "";
	if (!TOKEN_SHAPE.test(token)) {
		return { ok: false, error: "That does not look like a Cloudflare API token." };
	}
	let accountId = typeof input.accountId === "string" ? input.accountId.trim() : "";
	if (accountId && !ACCOUNT_ID_SHAPE.test(accountId)) {
		return { ok: false, error: "The account id should be 32 hexadecimal characters." };
	}

	let account: string | undefined;
	const listed = await cloudflareGet<Array<{ id?: string; name?: string }>>(
		"/accounts?per_page=50",
		token,
		doFetch,
	);
	if (!listed.ok && (listed.status === 401 || listed.status === 403) && !accountId) {
		return { ok: false, error: `Cloudflare rejected the token: ${listed.message}` };
	}
	if (!listed.ok && listed.status === 0) return { ok: false, error: listed.message };
	const accounts = (listed.ok && Array.isArray(listed.result) ? listed.result : [])
		.filter((a): a is { id: string; name?: string } => typeof a?.id === "string")
		.map((a) => ({ id: a.id, name: a.name ?? a.id }));
	if (accountId) {
		account = accounts.find((a) => a.id === accountId)?.name;
	} else if (accounts.length === 1) {
		accountId = accounts[0]!.id;
		account = accounts[0]!.name;
	} else if (accounts.length > 1) {
		return { ok: false, error: "This token can see several accounts. Choose one.", accounts };
	} else {
		return {
			ok: false,
			error: "This token cannot list its account. Enter the account id as well.",
		};
	}

	// The permission the checks need. Also proves the account id is right.
	const probe = await cloudflareGet<{ subdomain?: string }>(
		`/accounts/${accountId}/workers/subdomain`,
		token,
		doFetch,
	);
	if (!probe.ok) {
		// 10007: no workers.dev subdomain registered — the token still works.
		const usable = probe.status === 404 || probe.code === 10007;
		if (!usable) {
			return {
				ok: false,
				error:
					probe.status === 0
						? probe.message
						: `The token cannot read Workers on that account: ${probe.message}`,
			};
		}
	}

	await secrets.set("cloudflare", token);
	const file = await readConnections(deps.root);
	const stored: StoredConnection = {
		accountId,
		...(account ? { account } : {}),
		connectedAt: now().toISOString(),
	};
	file.connections.cloudflare = stored;
	await writeConnections(file, deps.root);
	return {
		ok: true,
		status: {
			provider: "cloudflare",
			connected: true,
			accountId,
			...(account ? { account } : {}),
			connectedAt: stored.connectedAt,
		},
	};
}

/** Forget a provider's credential and its metadata. Observations are kept. */
export async function disconnectProvider(
	provider: DeploymentProvider,
	deps: ProviderDeps = {},
): Promise<void> {
	const secrets = deps.secrets ?? keychain;
	try {
		await secrets.delete(provider);
	} catch {
		// Already gone.
	}
	const file = await readConnections(deps.root);
	delete file.connections[provider];
	await writeConnections(file, deps.root);
}

export interface CheckResult {
	ok: boolean;
	error?: string;
	/** Observations written by this check. */
	observations: InfraDeploymentObservation[];
	/** Keys this check did not look at, with the reason. */
	skipped: Array<{ resourceKey: string; reason: string }>;
}

/** `cloudflare:worker:name` → `name`. Names may not contain a colon. */
function parseKey(key: string): { provider: string; resourceType: string; identifier: string } | null {
	const [provider, resourceType, ...rest] = key.split(":");
	const identifier = rest.join(":");
	return provider && resourceType && identifier ? { provider, resourceType, identifier } : null;
}

/**
 * Look at the named Cloudflare resources and record what was seen.
 *
 * Three outcomes per Worker, kept apart on purpose:
 *   - it is there      → `deployed`, with its URL, dashboard page and version;
 *   - Cloudflare says it does not exist → `not-found`;
 *   - the question could not be asked (auth, network) → nothing is written if
 *     an observation already exists, `unknown` otherwise. A failed check must
 *     not erase what was known.
 */
export async function checkCloudflare(
	resourceKeys: readonly string[],
	deps: ProviderDeps = {},
): Promise<CheckResult> {
	const secrets = deps.secrets ?? keychain;
	const doFetch = deps.fetch ?? fetch;
	const now = deps.now ?? (() => new Date());
	const file = await readConnections(deps.root);
	const connection = file.connections.cloudflare;
	let token: string | null = null;
	try {
		token = connection ? await secrets.get("cloudflare") : null;
	} catch {
		token = null;
	}
	if (!connection || !token) {
		return { ok: false, error: "Cloudflare is not connected.", observations: [], skipped: [] };
	}
	const { accountId } = connection;

	const skipped: CheckResult["skipped"] = [];
	const workers: Array<{ key: string; name: string }> = [];
	for (const key of new Set(resourceKeys)) {
		const parsed = parseKey(key);
		if (!parsed || parsed.provider !== "cloudflare") continue;
		if (parsed.resourceType === "worker") workers.push({ key, name: parsed.identifier });
		else skipped.push({ resourceKey: key, reason: `${parsed.resourceType} is not checked yet` });
	}

	const observedAt = now().toISOString();
	const existing = new Set(
		(await listDeploymentObservations(workers.map((w) => w.key), deps.root)).map(
			(o) => o.resourceKey,
		),
	);

	// The account's workers.dev subdomain, once. Without it there is no URL to
	// offer, but a Worker can still be seen to exist.
	const sub = workers.length
		? await cloudflareGet<{ subdomain?: string }>(
				`/accounts/${accountId}/workers/subdomain`,
				token,
				doFetch,
			)
		: undefined;
	const accountSubdomain = sub?.ok && typeof sub.result?.subdomain === "string" ? sub.result.subdomain : undefined;

	const observations: InfraDeploymentObservation[] = [];
	let failure: string | undefined;
	for (const { key, name } of workers) {
		const script = encodeURIComponent(name);
		const state = await cloudflareGet<{ enabled?: boolean }>(
			`/accounts/${accountId}/workers/scripts/${script}/subdomain`,
			token,
			doFetch,
		);
		if (!state.ok) {
			if (state.status === 404 || state.code === 10007) {
				observations.push({ resourceKey: key, status: "not-found", observedAt, source: "cloudflare-api" });
			} else {
				failure = state.message;
				if (!existing.has(key)) {
					observations.push({ resourceKey: key, status: "unknown", observedAt, source: "cloudflare-api" });
				}
			}
			continue;
		}
		// Best effort: the Worker is known to exist whether or not this answers.
		const deployments = await cloudflareGet<{
			deployments?: Array<{ created_on?: string; versions?: Array<{ version_id?: string }> }>;
		}>(`/accounts/${accountId}/workers/scripts/${script}/deployments`, token, doFetch);
		const latest = deployments.ok ? deployments.result?.deployments?.[0] : undefined;
		const version = latest?.versions?.[0]?.version_id;
		const deployedAt =
			latest?.created_on && !Number.isNaN(Date.parse(latest.created_on))
				? new Date(latest.created_on).toISOString()
				: undefined;
		observations.push({
			resourceKey: key,
			status: "deployed",
			...(state.result?.enabled && accountSubdomain
				? { liveUrls: [`https://${name}.${accountSubdomain}.workers.dev`] }
				: {}),
			consoleUrl: `https://dash.cloudflare.com/${accountId}/workers/services/view/${script}/production`,
			...(typeof version === "string" ? { version } : {}),
			...(deployedAt ? { deployedAt } : {}),
			observedAt,
			source: "cloudflare-api",
		});
	}

	let written: InfraDeploymentObservation[] = [];
	if (observations.length > 0) {
		const put = await putDeploymentObservations(observations, deps.root);
		if (!put.ok) return { ok: false, error: put.error, observations: [], skipped };
		written = put.observations;
	}

	const after = await readConnections(deps.root);
	if (after.connections.cloudflare) {
		after.connections.cloudflare = {
			...after.connections.cloudflare,
			checkedAt: observedAt,
		};
		if (failure) after.connections.cloudflare.error = failure;
		else delete after.connections.cloudflare.error;
		await writeConnections(after, deps.root);
	}
	return {
		ok: !failure,
		...(failure ? { error: failure } : {}),
		observations: written,
		skipped,
	};
}
