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
		const route = routes[path];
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
				"cloudflare:r2_bucket:blobs",
				"neon:database:main",
			],
			d,
		);
		expect(result.ok).toBe(true);
		expect(result.skipped).toEqual([
			{ resourceKey: "cloudflare:r2_bucket:blobs", reason: "r2_bucket is not checked yet" },
		]);
		const byKey = new Map(
			(await listDeploymentObservations(undefined, root)).map((o) => [o.resourceKey, o]),
		);
		expect(byKey.get("cloudflare:worker:api")).toMatchObject({
			status: "deployed",
			liveUrls: ["https://api.acme.workers.dev/"],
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
		expect(result).toMatchObject({ ok: false, error: "Authentication error" });
		const byKey = new Map(
			(await listDeploymentObservations(undefined, root)).map((o) => [o.resourceKey, o]),
		);
		expect(byKey.get("cloudflare:worker:api")).toMatchObject({
			status: "deployed",
			liveUrls: ["https://api.example.com/"],
		});
		// Never seen before and could not be asked about: unknown, not not-found.
		expect(byKey.get("cloudflare:worker:new")).toMatchObject({ status: "unknown" });
		expect((await listProviderStatuses(d))[0]).toMatchObject({ error: "Authentication error" });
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
