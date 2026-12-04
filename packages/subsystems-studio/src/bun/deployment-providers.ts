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
 * only: Workers, R2, D1, KV, Queues and Containers. A resource type with no
 * lookup is reported as skipped rather than guessed at.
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
	// The containers API answers with the bare value, not the usual envelope.
	if (response.ok && (Array.isArray(body) || (isRecord(body) && !("success" in body)))) {
		return { ok: true, result: body as T };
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

/** What one lookup learned about one resource. */
type Seen =
	| {
			state: "deployed";
			resourceId?: string;
			liveUrls?: string[];
			consoleUrl?: string;
			version?: string;
			deployedAt?: string;
	  }
	| { state: "not-found" }
	/** The question could not be asked: auth, network, or an answer we cannot read. */
	| { state: "unknown"; reason: string };

interface CheckContext {
	accountId: string;
	get: <T>(path: string) => Promise<CloudflareResult<T>>;
	/** The account's workers.dev subdomain, fetched once and only if needed. */
	workersSubdomain: () => Promise<string | undefined>;
}

function missing(result: { status: number; code?: number }): boolean {
	return result.status === 404 || result.code === 10007;
}

function isoOrUndefined(value: unknown): string | undefined {
	return typeof value === "string" && !Number.isNaN(Date.parse(value))
		? new Date(value).toISOString()
		: undefined;
}

const dash = (accountId: string, path: string) => `https://dash.cloudflare.com/${accountId}/${path}`;

/**
 * One lookup per resource type. Each asks for exactly the declared thing — by
 * the same name or id the config uses — and never lists more of the account
 * than it needs to find it.
 */
const CHECKS: Record<string, (identifier: string, ctx: CheckContext) => Promise<Seen>> = {
	worker: async (name, ctx) => {
		const script = encodeURIComponent(name);
		const base = `/accounts/${ctx.accountId}/workers/scripts/${script}`;
		const state = await ctx.get<{ enabled?: boolean }>(`${base}/subdomain`);
		if (!state.ok) return missing(state) ? { state: "not-found" } : { state: "unknown", reason: state.message };

		// Everything below is best effort: the Worker is already known to exist.
		const liveUrls: string[] = [];
		const domains = await ctx.get<Array<{ hostname?: string }>>(
			`/accounts/${ctx.accountId}/workers/domains/records?service=${script}`,
		);
		if (domains.ok && Array.isArray(domains.result)) {
			for (const domain of domains.result) {
				if (typeof domain?.hostname === "string" && domain.hostname) {
					liveUrls.push(`https://${domain.hostname}`);
				}
			}
		}
		if (state.result?.enabled) {
			const subdomain = await ctx.workersSubdomain();
			if (subdomain) liveUrls.push(`https://${name}.${subdomain}.workers.dev`);
		}
		const deployments = await ctx.get<{
			deployments?: Array<{ created_on?: string; versions?: Array<{ version_id?: string }> }>;
		}>(`${base}/deployments`);
		const latest = deployments.ok ? deployments.result?.deployments?.[0] : undefined;
		const version = latest?.versions?.[0]?.version_id;
		const deployedAt = isoOrUndefined(latest?.created_on);
		return {
			state: "deployed",
			// A custom domain, when there is one, is the address people use.
			...(liveUrls.length > 0 ? { liveUrls } : {}),
			consoleUrl: dash(ctx.accountId, `workers/services/view/${script}/production`),
			...(typeof version === "string" ? { version } : {}),
			...(deployedAt ? { deployedAt } : {}),
		};
	},

	r2_bucket: async (name, ctx) => {
		const bucket = encodeURIComponent(name);
		const found = await ctx.get<{ creation_date?: string }>(
			`/accounts/${ctx.accountId}/r2/buckets/${bucket}`,
		);
		if (!found.ok) return missing(found) ? { state: "not-found" } : { state: "unknown", reason: found.message };
		return {
			state: "deployed",
			consoleUrl: dash(ctx.accountId, `r2/default/buckets/${bucket}`),
		};
	},

	d1_database: async (name, ctx) => {
		// The endpoint accepts a database name as well as its id.
		const found = await ctx.get<{ uuid?: string }>(
			`/accounts/${ctx.accountId}/d1/database/${encodeURIComponent(name)}`,
		);
		if (!found.ok) return missing(found) ? { state: "not-found" } : { state: "unknown", reason: found.message };
		const uuid = typeof found.result?.uuid === "string" ? found.result.uuid : undefined;
		return {
			state: "deployed",
			...(uuid ? { resourceId: uuid, consoleUrl: dash(ctx.accountId, `workers/d1/databases/${uuid}`) } : {}),
		};
	},

	kv_namespace: async (id, ctx) => {
		const found = await ctx.get<{ id?: string }>(
			`/accounts/${ctx.accountId}/storage/kv/namespaces/${encodeURIComponent(id)}`,
		);
		if (!found.ok) return missing(found) ? { state: "not-found" } : { state: "unknown", reason: found.message };
		return {
			state: "deployed",
			resourceId: id,
			consoleUrl: dash(ctx.accountId, `workers/kv/namespaces/${encodeURIComponent(id)}`),
		};
	},

	queue: async (name, ctx) => {
		const listed = await ctx.get<Array<{ queue_id?: string; queue_name?: string }>>(
			`/accounts/${ctx.accountId}/queues?name=${encodeURIComponent(name)}`,
		);
		if (!listed.ok) return { state: "unknown", reason: listed.message };
		if (!Array.isArray(listed.result)) return { state: "unknown", reason: "unexpected answer for queues" };
		// The filter may be a prefix match; only an exact name counts.
		const queue = listed.result.find((q) => q?.queue_name === name);
		if (!queue) return { state: "not-found" };
		return {
			state: "deployed",
			...(typeof queue.queue_id === "string" ? { resourceId: queue.queue_id } : {}),
		};
	},

	container: async (name, ctx) => {
		const listed = await ctx.get<Array<{ id?: string; name?: string; created_at?: string }>>(
			`/accounts/${ctx.accountId}/containers/applications?name=${encodeURIComponent(name)}`,
		);
		if (!listed.ok) return { state: "unknown", reason: listed.message };
		if (!Array.isArray(listed.result)) {
			return { state: "unknown", reason: "unexpected answer for container applications" };
		}
		const app = listed.result.find((a) => a?.name === name);
		if (!app) return { state: "not-found" };
		return {
			state: "deployed",
			...(typeof app.id === "string" ? { resourceId: app.id } : {}),
		};
	},
};

/** Resource types a check can look at. */
export const CLOUDFLARE_CHECKED_TYPES = Object.keys(CHECKS);

/**
 * Look at the named Cloudflare resources and record what was seen.
 *
 * Three outcomes per resource, kept apart on purpose:
 *   - it is there → `deployed`, with whatever address and dashboard page it has;
 *   - Cloudflare says it does not exist → `not-found`;
 *   - the question could not be asked (auth, network) → nothing is written if
 *     an observation already exists, `unknown` otherwise. A failed check must
 *     not erase what was known.
 *
 * Failures are per resource: a token that cannot read R2 still gets the
 * Workers checked, and the R2 failure is reported.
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
	const heldToken = token;

	const skipped: CheckResult["skipped"] = [];
	const targets: Array<{ key: string; resourceType: string; identifier: string }> = [];
	for (const key of new Set(resourceKeys)) {
		const parsed = parseKey(key);
		if (!parsed || parsed.provider !== "cloudflare") continue;
		if (CHECKS[parsed.resourceType]) targets.push({ key, ...parsed });
		else skipped.push({ resourceKey: key, reason: `${parsed.resourceType} is not checked yet` });
	}

	const observedAt = now().toISOString();
	const existing = new Set(
		(await listDeploymentObservations(targets.map((t) => t.key), deps.root)).map(
			(o) => o.resourceKey,
		),
	);

	let subdomain: Promise<string | undefined> | undefined;
	const ctx: CheckContext = {
		accountId,
		get: (path) => cloudflareGet(path, heldToken, doFetch),
		workersSubdomain: () => {
			subdomain ??= cloudflareGet<{ subdomain?: string }>(
				`/accounts/${accountId}/workers/subdomain`,
				heldToken,
				doFetch,
			).then((sub) =>
				sub.ok && typeof sub.result?.subdomain === "string" ? sub.result.subdomain : undefined,
			);
			return subdomain;
		},
	};

	const observations: InfraDeploymentObservation[] = [];
	const failures = new Set<string>();
	for (const { key, resourceType, identifier } of targets) {
		let seen: Seen;
		try {
			seen = await CHECKS[resourceType]!(identifier, ctx);
		} catch {
			seen = { state: "unknown", reason: `could not check ${resourceType}` };
		}
		if (seen.state === "unknown") {
			failures.add(`${resourceType.replace(/_/g, " ")}: ${seen.reason}`);
			if (!existing.has(key)) {
				observations.push({ resourceKey: key, status: "unknown", observedAt, source: "cloudflare-api" });
			}
			continue;
		}
		if (seen.state === "not-found") {
			observations.push({ resourceKey: key, status: "not-found", observedAt, source: "cloudflare-api" });
			continue;
		}
		const { state: _state, ...facts } = seen;
		observations.push({ resourceKey: key, status: "deployed", ...facts, observedAt, source: "cloudflare-api" });
	}
	const failure = failures.size > 0 ? [...failures].join("; ") : undefined;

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
