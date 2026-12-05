import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	checkCloudflare,
	connectCloudflare,
	disconnectProvider,
	listProviderStatuses,
	type ProviderDeps,
	type SecretStore,
} from "./deployment-providers";
import {
	listDeploymentObservations,
	putDeploymentObservations,
} from "./deployment-observation-store";

const TOKEN = "cf_test_token_0123456789abcdefghij";
const ACCOUNT = "a".repeat(32);

function memorySecrets(): SecretStore & { values: Map<string, string> } {
	const values = new Map<string, string>();
	return {
		values,
		get: async (name) => values.get(name) ?? null,
		set: async (name, value) => void values.set(name, value),
		delete: async (name) => void values.delete(name),
	};
}

type Route = { status?: number; result?: unknown; errors?: Array<{ code: number; message: string }> };

/** A Cloudflare API stand-in: path → answer. Records what it was asked. */
function fakeCloudflare(routes: Record<string, Route>) {
	const seen: Array<{ path: string; authorization: string | null }> = [];
	const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
		const url = new URL(String(input));
		const path = url.pathname.replace("/client/v4", "");
		seen.push({ path, authorization: new Headers(init?.headers).get("authorization") });
		// A route may be keyed with its query when the query selects the answer.
		const route = routes[`${path}${url.search}`] ?? routes[path];
		if (!route) {
			return Response.json(
				{ success: false, errors: [{ code: 10007, message: "not found" }] },
				{ status: 404 },
			);
		}
		const status = route.status ?? 200;
		return Response.json(
			{ success: status < 400, result: route.result ?? null, errors: route.errors ?? [] },
			{ status },
		);
	}) as typeof fetch;
	return { fetchImpl, seen };
}

let root: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "deploy-providers-"));
});
afterEach(() => {
	rmSync(root, { recursive: true, force: true });
});

function deps(secrets: SecretStore, fetchImpl: typeof fetch): ProviderDeps {
	return { secrets, fetch: fetchImpl, root, now: () => new Date("2026-12-03T12:00:00.000Z") };
}

describe("connectCloudflare", () => {
	test("resolves the single account, verifies Workers access, and keeps the token out of the file", async () => {
		const secrets = memorySecrets();
		const { fetchImpl, seen } = fakeCloudflare({
			"/accounts": { result: [{ id: ACCOUNT, name: "Acme" }] },
			[`/accounts/${ACCOUNT}/workers/subdomain`]: { result: { subdomain: "acme" } },
		});
		const result = await connectCloudflare({ token: `  ${TOKEN} ` }, deps(secrets, fetchImpl));
		expect(result).toMatchObject({
			ok: true,
			status: { provider: "cloudflare", connected: true, account: "Acme", accountId: ACCOUNT },
		});
		expect(secrets.values.get("cloudflare")).toBe(TOKEN);
		expect(seen.every((call) => call.authorization === `Bearer ${TOKEN}`)).toBe(true);
		expect(readFileSync(join(root, "connections.json"), "utf8")).not.toContain(TOKEN);
		expect(JSON.stringify(result)).not.toContain(TOKEN);

		const [status] = await listProviderStatuses(deps(secrets, fetchImpl));
		expect(status).toMatchObject({ connected: true, account: "Acme" });
	});

	test("refuses a malformed token before asking anyone", async () => {
		const secrets = memorySecrets();
		const { fetchImpl, seen } = fakeCloudflare({});
		const result = await connectCloudflare({ token: "has spaces in it" }, deps(secrets, fetchImpl));
		expect(result.ok).toBe(false);
		expect(seen).toHaveLength(0);
		expect(secrets.values.size).toBe(0);
	});

	test("several accounts: asks which, and stores nothing until told", async () => {
		const secrets = memorySecrets();
		const other = "b".repeat(32);
		const { fetchImpl } = fakeCloudflare({
			"/accounts": { result: [{ id: ACCOUNT, name: "Acme" }, { id: other, name: "Other" }] },
			[`/accounts/${other}/workers/subdomain`]: { result: { subdomain: "other" } },
		});
		const first = await connectCloudflare({ token: TOKEN }, deps(secrets, fetchImpl));
		expect(first).toMatchObject({ ok: false, accounts: [{ id: ACCOUNT }, { id: other }] });
		expect(secrets.values.size).toBe(0);
		const second = await connectCloudflare({ token: TOKEN, accountId: other }, deps(secrets, fetchImpl));
		expect(second).toMatchObject({ ok: true, status: { account: "Other", accountId: other } });
	});

	test("a token that cannot read Workers is not stored", async () => {
		const secrets = memorySecrets();
		const { fetchImpl } = fakeCloudflare({
			"/accounts": { result: [{ id: ACCOUNT, name: "Acme" }] },
			[`/accounts/${ACCOUNT}/workers/subdomain`]: {
				status: 403,
				errors: [{ code: 10000, message: "Authentication error" }],
			},
		});
		const result = await connectCloudflare({ token: TOKEN }, deps(secrets, fetchImpl));
		expect(result).toMatchObject({ ok: false });
		expect(secrets.values.size).toBe(0);
		expect((await listProviderStatuses(deps(secrets, fetchImpl)))[0]!.connected).toBe(false);
	});
});

describe("checkCloudflare", () => {
	const routes = {
		"/accounts": { result: [{ id: ACCOUNT, name: "Acme" }] },
		[`/accounts/${ACCOUNT}/workers/subdomain`]: { result: { subdomain: "acme" } },
		[`/accounts/${ACCOUNT}/workers/scripts/api/subdomain`]: { result: { enabled: true } },
		[`/accounts/${ACCOUNT}/workers/scripts/api/deployments`]: {
			result: {
				deployments: [{ created_on: "2026-12-01T10:00:00Z", versions: [{ version_id: "v-123" }] }],
			},
		},
		[`/accounts/${ACCOUNT}/workers/scripts/quiet/subdomain`]: { result: { enabled: false } },
		[`/accounts/${ACCOUNT}/workers/domains/records?service=api`]: { result: [{ hostname: "api.example.com" }] },
		[`/accounts/${ACCOUNT}/r2/buckets/blobs`]: { result: { name: "blobs" } },
		[`/accounts/${ACCOUNT}/d1/database/index`]: { result: { uuid: "d1-uuid", name: "index" } },
		[`/accounts/${ACCOUNT}/storage/kv/namespaces/kv123`]: { result: { id: "kv123", title: "CACHE" } },
		[`/accounts/${ACCOUNT}/queues`]: {
			result: [
				{ queue_id: "q-1", queue_name: "jobs" },
				{ queue_id: "q-2", queue_name: "jobs-dead" },
			],
		},
	};

	test("deployed, deployed-without-URL, not-found and skipped are told apart", async () => {
		const secrets = memorySecrets();
		const { fetchImpl } = fakeCloudflare(routes);
		const d = deps(secrets, fetchImpl);
		await connectCloudflare({ token: TOKEN }, d);
		const result = await checkCloudflare(
			[
				"cloudflare:worker:api",
				"cloudflare:worker:quiet",
				"cloudflare:worker:gone",
				"cloudflare:pages_project:site",
				"neon:database:main",
			],
			d,
		);
		expect(result.ok).toBe(true);
		expect(result.skipped).toEqual([
			{ resourceKey: "cloudflare:pages_project:site", reason: "pages_project is not checked yet" },
		]);
		const byKey = new Map(
			(await listDeploymentObservations(undefined, root)).map((o) => [o.resourceKey, o]),
		);
		expect(byKey.get("cloudflare:worker:api")).toMatchObject({
			status: "deployed",
			// The custom domain comes first: it is the address people use.
			liveUrls: ["https://api.example.com/", "https://api.acme.workers.dev/"],
			consoleUrl: `https://dash.cloudflare.com/${ACCOUNT}/workers/services/view/api/production`,
			version: "v-123",
			deployedAt: "2026-12-01T10:00:00.000Z",
			source: "cloudflare-api",
		});
		expect(byKey.get("cloudflare:worker:quiet")).toMatchObject({ status: "deployed" });
		expect(byKey.get("cloudflare:worker:quiet")!.liveUrls).toBeUndefined();
		expect(byKey.get("cloudflare:worker:gone")).toMatchObject({ status: "not-found" });
		expect(byKey.has("neon:database:main")).toBe(false);
		expect((await listProviderStatuses(d))[0]).toMatchObject({
			checkedAt: "2026-12-03T12:00:00.000Z",
		});
	});

	test("a failed check does not erase what was already known", async () => {
		const secrets = memorySecrets();
		const good = fakeCloudflare(routes);
		await connectCloudflare({ token: TOKEN }, deps(secrets, good.fetchImpl));
		await putDeploymentObservations(
			[{ resourceKey: "cloudflare:worker:api", status: "deployed", liveUrls: ["https://api.example.com"] }],
			root,
		);
		const denied = fakeCloudflare({
			[`/accounts/${ACCOUNT}/workers/scripts/api/subdomain`]: {
				status: 403,
				errors: [{ code: 10000, message: "Authentication error" }],
			},
			[`/accounts/${ACCOUNT}/workers/scripts/new/subdomain`]: {
				status: 403,
				errors: [{ code: 10000, message: "Authentication error" }],
			},
		});
		const d = deps(secrets, denied.fetchImpl);
		const result = await checkCloudflare(["cloudflare:worker:api", "cloudflare:worker:new"], d);
		expect(result).toMatchObject({ ok: false, error: "worker: Authentication error" });
		const byKey = new Map(
			(await listDeploymentObservations(undefined, root)).map((o) => [o.resourceKey, o]),
		);
		expect(byKey.get("cloudflare:worker:api")).toMatchObject({
			status: "deployed",
			liveUrls: ["https://api.example.com/"],
		});
		// Never seen before and could not be asked about: unknown, not not-found.
		expect(byKey.get("cloudflare:worker:new")).toMatchObject({ status: "unknown" });
		expect((await listProviderStatuses(d))[0]).toMatchObject({
			error: "worker: Authentication error",
		});
	});

	test("stores, queues and containers: found by the declared name or id, or reported absent", async () => {
		const secrets = memorySecrets();
		const { fetchImpl, seen } = fakeCloudflare(routes);
		const d = deps(secrets, fetchImpl);
		await connectCloudflare({ token: TOKEN }, d);
		// The containers API answers with a bare array, not the usual envelope.
		const withContainers = (async (input: string | URL | Request, init?: RequestInit) => {
			const url = new URL(String(input));
			if (url.pathname.endsWith("/containers/applications")) {
				seen.push({ path: url.pathname, authorization: null });
				return Response.json([{ id: "app-1", name: "openbot-openbot" }]);
			}
			return fetchImpl(input, init);
		}) as typeof fetch;
		const result = await checkCloudflare(
			[
				"cloudflare:r2_bucket:blobs",
				"cloudflare:r2_bucket:gone",
				"cloudflare:d1_database:index",
				"cloudflare:kv_namespace:kv123",
				"cloudflare:queue:jobs",
				"cloudflare:queue:job",
				"cloudflare:container:openbot-openbot",
				"cloudflare:container:other",
			],
			{ ...d, fetch: withContainers },
		);
		expect(result).toMatchObject({ ok: true, skipped: [] });
		const byKey = new Map(
			(await listDeploymentObservations(undefined, root)).map((o) => [o.resourceKey, o]),
		);
		expect(byKey.get("cloudflare:r2_bucket:blobs")).toMatchObject({
			status: "deployed",
			consoleUrl: `https://dash.cloudflare.com/${ACCOUNT}/r2/default/buckets/blobs`,
		});
		expect(byKey.get("cloudflare:r2_bucket:gone")).toMatchObject({ status: "not-found" });
		expect(byKey.get("cloudflare:d1_database:index")).toMatchObject({
			status: "deployed",
			resourceId: "d1-uuid",
			consoleUrl: `https://dash.cloudflare.com/${ACCOUNT}/workers/d1/databases/d1-uuid`,
		});
		expect(byKey.get("cloudflare:kv_namespace:kv123")).toMatchObject({
			status: "deployed",
			consoleUrl: `https://dash.cloudflare.com/${ACCOUNT}/workers/kv/namespaces/kv123`,
		});
		expect(byKey.get("cloudflare:queue:jobs")).toMatchObject({ status: "deployed", resourceId: "q-1" });
		// A name that only prefixes a real queue is not that queue.
		expect(byKey.get("cloudflare:queue:job")).toMatchObject({ status: "not-found" });
		expect(byKey.get("cloudflare:container:openbot-openbot")).toMatchObject({
			status: "deployed",
			resourceId: "app-1",
		});
		expect(byKey.get("cloudflare:container:other")).toMatchObject({ status: "not-found" });
		// No store has an address of its own.
		expect(byKey.get("cloudflare:r2_bucket:blobs")!.liveUrls).toBeUndefined();
	});

	test("a token that cannot read one resource type still checks the others", async () => {
		const secrets = memorySecrets();
		const { fetchImpl } = fakeCloudflare({
			...routes,
			[`/accounts/${ACCOUNT}/r2/buckets/blobs`]: {
				status: 403,
				errors: [{ code: 10000, message: "Authentication error" }],
			},
		});
		const d = deps(secrets, fetchImpl);
		await connectCloudflare({ token: TOKEN }, d);
		const result = await checkCloudflare(["cloudflare:worker:api", "cloudflare:r2_bucket:blobs"], d);
		expect(result).toMatchObject({ ok: false, error: "r2 bucket: Authentication error" });
		const byKey = new Map(
			(await listDeploymentObservations(undefined, root)).map((o) => [o.resourceKey, o]),
		);
		expect(byKey.get("cloudflare:worker:api")).toMatchObject({ status: "deployed" });
		expect(byKey.get("cloudflare:r2_bucket:blobs")).toMatchObject({ status: "unknown" });
	});

	test("not connected: says so and writes nothing", async () => {
		const secrets = memorySecrets();
		const { fetchImpl, seen } = fakeCloudflare(routes);
		const result = await checkCloudflare(["cloudflare:worker:api"], deps(secrets, fetchImpl));
		expect(result).toMatchObject({ ok: false, observations: [] });
		expect(seen).toHaveLength(0);
	});

	test("disconnect removes the token and the connection, keeps observations", async () => {
		const secrets = memorySecrets();
		const { fetchImpl } = fakeCloudflare(routes);
		const d = deps(secrets, fetchImpl);
		await connectCloudflare({ token: TOKEN }, d);
		await checkCloudflare(["cloudflare:worker:api"], d);
		await disconnectProvider("cloudflare", d);
		expect(secrets.values.size).toBe(0);
		expect((await listProviderStatuses(d))[0]).toEqual({ provider: "cloudflare", connected: false });
		expect(await listDeploymentObservations(undefined, root)).toHaveLength(1);
	});
});

describe("neon", () => {
	const KEY = `napi_${"k".repeat(64)}`;

	/** A Neon API stand-in: path (with query, when given) → body. */
	function fakeNeon(routes: Record<string, { status?: number; body: unknown }>) {
		const seen: string[] = [];
		const fetchImpl = (async (input: string | URL | Request) => {
			const url = new URL(String(input));
			const path = url.pathname.replace("/api/v2", "");
			seen.push(`${url.host}${path}`);
			const route = routes[`${path}${url.search}`] ?? routes[path];
			if (!route) return Response.json({ code: "", message: "not found" }, { status: 404 });
			return Response.json(route.body, { status: route.status ?? 200 });
		}) as typeof fetch;
		return { fetchImpl, seen };
	}

	test("connect stores the key in the keychain only, then a check records the database", async () => {
		const { connectProvider, checkDeployments } = await import("./deployment-providers");
		const secrets = memorySecrets();
		const { fetchImpl, seen } = fakeNeon({
			"/projects?limit=1": { body: { projects: [] } },
			"/users/me": { body: { name: "Ada", last_name: "Lovelace" } },
			"/projects?limit=100&search=openbot": {
				body: { projects: [{ id: "calm-sea-2", name: "openbot" }] },
			},
		});
		const connected = await connectProvider("neon", { token: KEY }, deps(secrets, fetchImpl));
		expect(connected).toEqual({
			ok: true,
			status: {
				provider: "neon",
				connected: true,
				account: "Ada Lovelace",
				connectedAt: "2026-12-03T12:00:00.000Z",
			},
		});
		expect(secrets.values.get("neon")).toBe(KEY);
		expect(readFileSync(join(root, "connections.json"), "utf8")).not.toContain(KEY);

		const checked = await checkDeployments(
			["neon:database:openbot", "aws:lambda:thing"],
			deps(secrets, fetchImpl),
		);
		expect(checked.ok).toBe(true);
		expect(checked.observations.map((o) => [o.resourceKey, o.status, o.source])).toEqual([
			["neon:database:openbot", "deployed", "neon-api"],
		]);
		// A provider with no check is named, not dropped.
		expect(checked.skipped).toEqual([
			{ resourceKey: "aws:lambda:thing", reason: "aws is not checked yet" },
		]);
		expect(seen.every((call) => call.startsWith("console.neon.tech/"))).toBe(true);
		expect((await listDeploymentObservations(["neon:database:openbot"], root))[0]?.status).toBe(
			"deployed",
		);
		const statuses = await listProviderStatuses(deps(secrets, fetchImpl));
		expect(statuses.find((s) => s.provider === "neon")).toMatchObject({
			connected: true,
			checkedAt: "2026-12-03T12:00:00.000Z",
		});
	});

	test("several organizations: asks which, and the choice is kept as the account id", async () => {
		const { connectProvider } = await import("./deployment-providers");
		const secrets = memorySecrets();
		const { fetchImpl } = fakeNeon({
			"/projects?limit=1": { status: 400, body: { code: "", message: "org_id is required" } },
			"/projects?limit=1&org_id=org-b": { body: { projects: [] } },
			"/users/me/organizations": {
				body: { organizations: [{ id: "org-a", name: "A" }, { id: "org-b", name: "B" }] },
			},
			"/organizations/org-b": { body: { id: "org-b", name: "B" } },
		});
		const first = await connectProvider("neon", { token: KEY }, deps(secrets, fetchImpl));
		expect(first.ok).toBe(false);
		expect(!first.ok && first.accounts?.map((a) => a.id)).toEqual(["org-a", "org-b"]);
		expect(secrets.values.size).toBe(0);

		const second = await connectProvider(
			"neon",
			{ token: KEY, accountId: "org-b" },
			deps(secrets, fetchImpl),
		);
		expect(second.ok && second.status).toMatchObject({ accountId: "org-b", account: "B" });
	});

	test("a check with Neon not connected says so and writes nothing", async () => {
		const { checkDeployments } = await import("./deployment-providers");
		const secrets = memorySecrets();
		const result = await checkDeployments(["neon:database:openbot"], deps(secrets, fakeNeon({}).fetchImpl));
		expect(result).toEqual({ ok: false, error: "Neon is not connected.", observations: [], skipped: [] });
	});
});
