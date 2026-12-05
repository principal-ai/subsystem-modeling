/**
 * Provider connections — the credentials Studio uses to look at a live
 * account, and where it keeps what the checks saw.
 *
 * Two stores, split by sensitivity:
 *
 *   - the token goes to the OS keychain (`Bun.secrets`) and is never written to
 *     disk by us, never returned over HTTP or RPC, and never logged;
 *   - what is safe to show (which account, when it was connected and last
 *     checked) goes to `~/.principal/deployments/connections.json`.
 *
 * The checks themselves live in `@principal-ai/subsystems-core`, shared with
 * every other host that looks at a live account. Here a check is given the
 * stored token, and what it saw is written to the observation store, which is
 * the only thing the views read.
 */

import { promises as fs } from "node:fs";
import { join } from "node:path";
import {
	CLOUDFLARE_OBSERVED_TYPES,
	observeCloudflare,
	observeNeon,
	resolveCloudflareAccount,
	resolveNeonAccount,
	withoutUnknownOverwrites,
	type InfraDeploymentObservation,
	type InfraObserveResult,
} from "@principal-ai/subsystems-core";
import {
	DEPLOYMENT_PROVIDERS,
	PROVIDER_SETUP,
	isDeploymentProvider,
	type DeploymentProvider,
} from "../shared/deploymentProviders";
import {
	deploymentsRoot,
	listDeploymentObservations,
	putDeploymentObservations,
} from "./deployment-observation-store";

const KEYCHAIN_SERVICE = "ai.principal.studio.deployments";
const CONNECTIONS_FILE = "connections.json";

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
	/** The Cloudflare account, or the Neon organization when the key needs one. */
	accountId?: string;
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
						...(stored.accountId ? { accountId: stored.accountId } : {}),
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

/** API tokens and keys are URL-safe text; anything else was a paste error. */
const TOKEN_SHAPE = /^[A-Za-z0-9_-]{20,200}$/;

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
	const resolved = await resolveCloudflareAccount(
		{
			token,
			...(typeof input.accountId === "string" ? { accountId: input.accountId } : {}),
		},
		{ fetch: doFetch },
	);
	if (!resolved.ok) return resolved;
	const { accountId, account } = resolved;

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

/**
 * Verify a Neon API key and store it. It must be able to list projects; a
 * personal key whose owner is in several organizations has to name one, which
 * arrives here as `accountId`.
 */
export async function connectNeon(
	input: { token?: unknown; accountId?: unknown },
	deps: ProviderDeps = {},
): Promise<ConnectResult> {
	const secrets = deps.secrets ?? keychain;
	const now = deps.now ?? (() => new Date());

	const token = typeof input.token === "string" ? input.token.trim() : "";
	if (!TOKEN_SHAPE.test(token)) {
		return { ok: false, error: "That does not look like a Neon API key." };
	}
	const resolved = await resolveNeonAccount(
		{
			token,
			...(typeof input.accountId === "string" && input.accountId.trim()
				? { orgId: input.accountId }
				: {}),
		},
		{ fetch: deps.fetch ?? fetch },
	);
	if (!resolved.ok) return resolved;
	const { orgId, account } = resolved;

	await secrets.set("neon", token);
	const file = await readConnections(deps.root);
	const stored: StoredConnection = {
		...(orgId ? { accountId: orgId } : {}),
		...(account ? { account } : {}),
		connectedAt: now().toISOString(),
	};
	file.connections.neon = stored;
	await writeConnections(file, deps.root);
	return {
		ok: true,
		status: {
			provider: "neon",
			connected: true,
			...(orgId ? { accountId: orgId } : {}),
			...(account ? { account } : {}),
			connectedAt: stored.connectedAt,
		},
	};
}

/** Verify and store a credential for whichever provider is named. */
export function connectProvider(
	provider: DeploymentProvider,
	input: { token?: unknown; accountId?: unknown },
	deps: ProviderDeps = {},
): Promise<ConnectResult> {
	return provider === "neon" ? connectNeon(input, deps) : connectCloudflare(input, deps);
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

/** Resource types a check can look at. */
export const CLOUDFLARE_CHECKED_TYPES = CLOUDFLARE_OBSERVED_TYPES;

/** How each provider is asked, given its stored credential. */
const OBSERVERS: Record<
	DeploymentProvider,
	(
		resourceKeys: readonly string[],
		token: string,
		connection: StoredConnection,
		deps: { fetch?: typeof fetch; now?: () => Date },
	) => Promise<InfraObserveResult>
> = {
	cloudflare: (keys, token, connection, deps) =>
		observeCloudflare(keys, { token, accountId: connection.accountId ?? "" }, deps),
	neon: (keys, token, connection, deps) =>
		observeNeon(
			keys,
			{ token, ...(connection.accountId ? { orgId: connection.accountId } : {}) },
			deps,
		),
};

/**
 * Look at one provider's resources with its stored credential and record what
 * was seen. Keys for other providers are ignored.
 *
 * A resource the question could not be asked about (auth, network) is written
 * as `unknown` only when nothing is known about it yet: a failed check must
 * not erase what was known.
 */
export async function checkProvider(
	provider: DeploymentProvider,
	resourceKeys: readonly string[],
	deps: ProviderDeps = {},
): Promise<CheckResult> {
	const secrets = deps.secrets ?? keychain;
	const file = await readConnections(deps.root);
	const connection = file.connections[provider];
	let token: string | null = null;
	try {
		token = connection ? await secrets.get(provider) : null;
	} catch {
		token = null;
	}
	if (!connection || !token) {
		return {
			ok: false,
			error: `${PROVIDER_SETUP[provider].name} is not connected.`,
			observations: [],
			skipped: [],
		};
	}

	const seen = await OBSERVERS[provider](resourceKeys, token, connection, {
		...(deps.fetch ? { fetch: deps.fetch } : {}),
		...(deps.now ? { now: deps.now } : {}),
	});
	const { skipped, failure } = seen;
	const existing = new Set(
		(
			await listDeploymentObservations(
				seen.observations.map((o) => o.resourceKey),
				deps.root,
			)
		).map((o) => o.resourceKey),
	);
	const observations = withoutUnknownOverwrites(seen.observations, existing);

	let written: InfraDeploymentObservation[] = [];
	if (observations.length > 0) {
		const put = await putDeploymentObservations(observations, deps.root);
		if (!put.ok) return { ok: false, error: put.error, observations: [], skipped };
		written = put.observations;
	}

	const after = await readConnections(deps.root);
	const current = after.connections[provider];
	if (current) {
		const next: StoredConnection = {
			...current,
			checkedAt: seen.observations[0]?.observedAt ?? (deps.now ?? (() => new Date()))().toISOString(),
		};
		if (failure) next.error = failure;
		else delete next.error;
		after.connections[provider] = next;
		await writeConnections(after, deps.root);
	}
	return {
		ok: !failure,
		...(failure ? { error: failure } : {}),
		observations: written,
		skipped,
	};
}

/** Look at the named Cloudflare resources. See {@link checkProvider}. */
export function checkCloudflare(
	resourceKeys: readonly string[],
	deps: ProviderDeps = {},
): Promise<CheckResult> {
	return checkProvider("cloudflare", resourceKeys, deps);
}

/**
 * Look at the named resources, each on its own provider. A key for a provider
 * that has no check comes back in `skipped` rather than being dropped; a
 * provider that is not connected is an error, and does not stop the others.
 */
export async function checkDeployments(
	resourceKeys: readonly string[],
	deps: ProviderDeps = {},
): Promise<CheckResult> {
	const byProvider = new Map<DeploymentProvider, string[]>();
	const skipped: CheckResult["skipped"] = [];
	for (const key of new Set(resourceKeys)) {
		const provider = key.split(":")[0] ?? "";
		if (isDeploymentProvider(provider)) {
			byProvider.set(provider, [...(byProvider.get(provider) ?? []), key]);
		} else {
			skipped.push({ resourceKey: key, reason: `${provider || "this provider"} is not checked yet` });
		}
	}
	const observations: InfraDeploymentObservation[] = [];
	const errors: string[] = [];
	for (const [provider, keys] of byProvider) {
		const result = await checkProvider(provider, keys, deps);
		observations.push(...result.observations);
		skipped.push(...result.skipped);
		if (!result.ok) errors.push(result.error ?? `${PROVIDER_SETUP[provider].name} check failed`);
	}
	return {
		ok: errors.length === 0,
		...(errors.length > 0 ? { error: errors.join("; ") } : {}),
		observations,
		skipped,
	};
}
