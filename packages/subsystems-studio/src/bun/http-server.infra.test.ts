import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { handleSubsystemModelRequest } from "./http-server";
import { buildInfraSketch } from "./infra-sketch";
import { parseDeploymentObservation } from "./deployment-observation-store";

const noop = async () => ({ ok: true });

/** The fields of a stored sketch node these tests read. */
interface StoredNode {
	id: string;
	technology?: string;
	state: string;
	description?: string;
	deployment: {
		resourceKey: string;
		provider: string;
		resourceType: string;
		name: string;
		source?: { tool: string; file: string; pointer: string };
	};
}

function call(path: string, init?: RequestInit): Promise<Response> {
	return handleSubsystemModelRequest(
		new Request(`http://127.0.0.1:3045${path}`, init),
		noop,
		noop,
		noop,
	);
}

function send(method: string, path: string, body: unknown): Promise<Response> {
	return call(path, {
		method,
		headers: { "Content-Type": "application/json" },
		body: JSON.stringify(body),
	});
}

const TOPIC_SHARE = `{
  "name": "topic-share",
  "main": "src/worker/index.ts",
  // comments and trailing commas are allowed
  "assets": { "binding": "ASSETS" },
  "r2_buckets": [{ "binding": "TOPIC_BLOBS", "bucket_name": "topic-share" }],
  "d1_databases": [
    { "binding": "SHARE_INDEX", "database_name": "topic-share", "database_id": "d1-id" },
  ],
  "triggers": { "crons": ["17 4 * * *"] },
}`;

const DEV_FEED = `{
  "name": "dev-feed",
  "main": "src/worker/index.ts",
  "vars": { "ALLOWED_ORGS": "secret-looking-value" },
  "kv_namespaces": [{ "binding": "CACHE", "id": "kv-id" }]
}`;

let work: string;
const saved: Record<string, string | undefined> = {};
const ENV = ["PRINCIPAL_C4_SKETCHES_HOME", "PRINCIPAL_DEPLOYMENTS_HOME"] as const;

function repo(name: string, files: Record<string, string>): string {
	const dir = join(work, name);
	for (const [file, content] of Object.entries(files)) {
		mkdirSync(join(dir, file, ".."), { recursive: true });
		writeFileSync(join(dir, file), content);
	}
	return dir;
}

beforeEach(() => {
	work = mkdtempSync(join(tmpdir(), "infra-http-"));
	for (const key of ENV) {
		saved[key] = process.env[key];
		process.env[key] = join(work, key);
	}
});

afterEach(() => {
	for (const key of ENV) {
		if (saved[key] === undefined) delete process.env[key];
		else process.env[key] = saved[key];
	}
	rmSync(work, { recursive: true, force: true });
});

describe("POST /api/c4-sketches/from-infra", () => {
	test("proposes containers with deployment anchors from two wrangler configs", async () => {
		const res = await send("POST", "/api/c4-sketches/from-infra", {
			title: "Feeds",
			repos: [
				{ path: repo("dev-feed", { "wrangler.jsonc": DEV_FEED }), repoKey: "pkg:github/acme/dev-feed" },
				{ path: repo("topic-share", { "wrangler.jsonc": TOPIC_SHARE }), repoKey: "pkg:github/acme/topic-share" },
			],
		});
		expect(res.status).toBe(201);
		const body = (await res.json()) as {
			sketch: {
				id: string;
				repoKeys: string[];
				model: {
					nodes: StoredNode[];
					edges: Array<{ source: string; target: string; label: string }>;
				};
			};
			filesRead: string[];
		};
		expect(body.sketch.repoKeys).toEqual(["pkg:github/acme/dev-feed", "pkg:github/acme/topic-share"]);
		expect(body.filesRead).toHaveLength(2);
		expect(body.sketch.model.nodes.map((n) => [n.id, n.technology, n.state])).toEqual([
			["container:dev-feed", "Cloudflare Worker", "proposed"],
			["container:cache-kv", "Cloudflare KV", "proposed"],
			["container:topic-share", "Cloudflare Worker", "proposed"],
			["container:topic-share-r2", "Cloudflare R2", "proposed"],
			["container:topic-share-d1", "Cloudflare D1", "proposed"],
		]);
		const worker = body.sketch.model.nodes[2]!;
		expect(worker.deployment).toEqual({
			resourceKey: "cloudflare:worker:topic-share",
			provider: "cloudflare",
			resourceType: "worker",
			name: "topic-share",
			source: { tool: "wrangler", file: "wrangler.jsonc", pointer: "" },
		});
		expect(worker.description).toBe(
			"Entry src/worker/index.ts; serves static assets; cron 17 4 * * *.",
		);
		expect(body.sketch.model.nodes[1]!.description).toBe("Bound by dev-feed as env.CACHE.");
		expect(body.sketch.model.edges.map((e) => e.label)).toEqual([
			"env.CACHE",
			"env.TOPIC_BLOBS",
			"env.SHARE_INDEX",
		]);
		// Env values never reach the sketch.
		expect(JSON.stringify(body)).not.toContain("secret-looking-value");

		// The anchor survives the store round trip.
		const read = await call(`/api/c4-sketches/${body.sketch.id}`);
		const stored = (await read.json()) as { sketch: { model: { nodes: StoredNode[] } } };
		expect(stored.sketch.model.nodes[0]!.deployment.resourceKey).toBe("cloudflare:worker:dev-feed");
	});

	test("reads listed files, including terraform JSON in a subdirectory", async () => {
		const state = {
			values: {
				root_module: {
					resources: [
						{
							address: "cloudflare_r2_bucket.blobs",
							mode: "managed",
							type: "cloudflare_r2_bucket",
							values: { id: "blobs", name: "blobs" },
						},
					],
				},
			},
		};
		const result = await buildInfraSketch({
			repos: [{ path: repo("tf", { "infra/state.json": JSON.stringify(state) }), terraform: ["infra/state.json"] }],
		});
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(result.input.model.nodes).toHaveLength(1);
		expect((result.input.model.nodes[0] as unknown as StoredNode).deployment.source).toEqual({
			tool: "terraform",
			file: "infra/state.json",
			pointer: "cloudflare_r2_bucket.blobs",
		});
	});

	test("says why when there is nothing to read or the request is unsafe", async () => {
		const empty = await send("POST", "/api/c4-sketches/from-infra", {
			repos: [{ path: repo("empty", { "README.md": "x" }) }],
		});
		expect(empty.status).toBe(400);
		expect(((await empty.json()) as { error: string }).error).toContain("no wrangler.jsonc");

		const escape = await send("POST", "/api/c4-sketches/from-infra", {
			repos: [{ path: repo("a", { "wrangler.jsonc": DEV_FEED }), wrangler: ["../a/wrangler.jsonc/../../secret"] }],
		});
		expect(escape.status).toBe(400);
		expect(((await escape.json()) as { error: string }).error).toContain("must be a path inside");

		const relative = await send("POST", "/api/c4-sketches/from-infra", { repos: [{ path: "dev-feed" }] });
		expect(relative.status).toBe(400);

		const broken = await send("POST", "/api/c4-sketches/from-infra", {
			repos: [{ path: repo("broken", { "wrangler.jsonc": '{ "name": ' }) }],
		});
		expect(broken.status).toBe(400);
		expect(((await broken.json()) as { error: string }).error).toContain("could not parse");
	});

	test("refuses two resources that would share a container id", async () => {
		const other = DEV_FEED.replace("dev-feed", "other-feed").replace("kv-id", "kv-id-2");
		const res = await send("POST", "/api/c4-sketches/from-infra", {
			repos: [
				{ path: repo("one", { "wrangler.jsonc": DEV_FEED }) },
				{ path: repo("two", { "wrangler.jsonc": other }) },
			],
		});
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: string }).error).toContain("container:cache-kv");
	});
});

describe("/api/deployments/observations", () => {
	const KEY = "cloudflare:worker:topic-share";

	test("stores only the known fields, and reads back by key", async () => {
		const put = await send("PUT", "/api/deployments/observations", {
			observations: [
				{
					resourceKey: KEY,
					status: "deployed",
					liveUrls: ["https://share.example.com"],
					consoleUrl: "https://dash.example.com/topic-share",
					apiToken: "must-not-be-stored",
				},
			],
		});
		expect(put.status).toBe(200);

		const all = (await (await call("/api/deployments/observations")).json()) as {
			observations: Array<Record<string, unknown>>;
		};
		expect(all.observations).toHaveLength(1);
		expect(all.observations[0]).toMatchObject({
			resourceKey: KEY,
			status: "deployed",
			liveUrls: ["https://share.example.com/"],
			source: "authored",
		});
		expect(typeof all.observations[0]!["observedAt"]).toBe("string");
		expect(JSON.stringify(all)).not.toContain("must-not-be-stored");

		const miss = (await (
			await call("/api/deployments/observations?key=cloudflare:worker:nope")
		).json()) as { observations: unknown[] };
		expect(miss.observations).toEqual([]);
		const hit = (await (
			await call(`/api/deployments/observations?key=${encodeURIComponent(KEY)}`)
		).json()) as { observations: unknown[] };
		expect(hit.observations).toHaveLength(1);
	});

	test("rejects a whole batch when one entry is invalid", async () => {
		const res = await send("PUT", "/api/deployments/observations", {
			observations: [
				{ resourceKey: KEY, status: "deployed" },
				{ resourceKey: "x", status: "deployed", liveUrls: ["javascript:alert(1)"] },
			],
		});
		expect(res.status).toBe(400);
		expect(((await res.json()) as { error: string }).error).toContain("observations[1]");
		const all = (await (await call("/api/deployments/observations")).json()) as {
			observations: unknown[];
		};
		expect(all.observations).toEqual([]);
	});

	test("delete forgets one resource", async () => {
		await send("PUT", "/api/deployments/observations", {
			observations: [{ resourceKey: KEY, status: "not-found" }],
		});
		const path = `/api/deployments/observations?key=${encodeURIComponent(KEY)}`;
		expect((await call(path, { method: "DELETE" })).status).toBe(200);
		expect((await call(path, { method: "DELETE" })).status).toBe(404);
		expect((await call("/api/deployments/observations", { method: "DELETE" })).status).toBe(400);
	});
});

describe("parseDeploymentObservation", () => {
	test("requires a key and a known status; keeps a supplied timestamp", () => {
		expect(parseDeploymentObservation({ status: "deployed" }).ok).toBe(false);
		expect(parseDeploymentObservation({ resourceKey: "k", status: "running" }).ok).toBe(false);
		expect(parseDeploymentObservation({ resourceKey: "k", status: "unknown", observedAt: "nope" }).ok).toBe(false);
		const parsed = parseDeploymentObservation({
			resourceKey: "k",
			status: "unknown",
			observedAt: "2026-11-29T09:00:00Z",
			source: "cloudflare-api",
		});
		expect(parsed).toEqual({
			ok: true,
			observation: {
				resourceKey: "k",
				status: "unknown",
				observedAt: "2026-11-29T09:00:00.000Z",
				source: "cloudflare-api",
			},
		});
	});
});

describe("/api/deployments/providers", () => {
	test("lists what can be connected, with nothing connected and no token in sight", async () => {
		const res = await call("/api/deployments/providers");
		expect(res.status).toBe(200);
		const body = (await res.json()) as {
			providers: Array<{ provider: string; connected: boolean }>;
			setup: Record<string, { tokenUrl: string }>;
		};
		expect(body.providers).toEqual([
			{ provider: "cloudflare", connected: false },
			{ provider: "neon", connected: false },
		]);
		expect(body.setup["cloudflare"]!.tokenUrl).toStartWith("https://dash.cloudflare.com/");
	});

	test("refuses a malformed token and an unknown provider without storing anything", async () => {
		const bad = await send("PUT", "/api/deployments/providers/cloudflare", { token: "not a token" });
		expect(bad.status).toBe(400);
		expect((await send("PUT", "/api/deployments/providers/aws", { token: "x" })).status).toBe(404);
		const after = (await (await call("/api/deployments/providers")).json()) as {
			providers: Array<{ connected: boolean }>;
		};
		expect(after.providers[0]!.connected).toBe(false);
	});

	test("a check with nothing connected is a 409, and needs keys", async () => {
		expect((await send("POST", "/api/deployments/check", {})).status).toBe(400);
		const res = await send("POST", "/api/deployments/check", {
			resourceKeys: ["cloudflare:worker:api"],
		});
		expect(res.status).toBe(409);
		expect(((await res.json()) as { error: string }).error).toContain("not connected");
	});
});
