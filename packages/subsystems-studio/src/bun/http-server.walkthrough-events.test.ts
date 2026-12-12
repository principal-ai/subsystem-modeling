import { afterEach, describe, expect, test } from "bun:test";
import {
	handleSubsystemModelRequest,
	setAgentWalkthroughEventHandler,
} from "./http-server";

const noop = async () => ({ ok: true });
const URL_ = "http://127.0.0.1:3045/api/subsystem-model/m1/walkthrough-events";

function call(method: string, body?: unknown): Promise<Response> {
	return handleSubsystemModelRequest(
		new Request(URL_, {
			method,
			headers: { "Content-Type": "application/json" },
			body: body === undefined ? undefined : JSON.stringify(body),
		}),
		noop,
		noop,
		noop,
	);
}

afterEach(async () => {
	setAgentWalkthroughEventHandler(null);
	await call("DELETE");
});

describe("walkthrough-events route", () => {
	test("POST pushes to the handler and buffers the event", async () => {
		const seen: unknown[] = [];
		setAgentWalkthroughEventHandler((graphId, event) => seen.push({ graphId, event }));
		const event = { kind: "agent-working", id: "e1", text: "t", workingOn: "x" };
		const res = await call("POST", event);
		expect(res.status).toBe(202);
		expect(seen).toEqual([{ graphId: "m1", event }]);
		const list = (await (await call("GET")).json()) as { events: unknown[] };
		expect(list.events).toEqual([event]);
	});

	test("rejects unknown kinds and missing ids", async () => {
		expect((await call("POST", { kind: "nope", id: "e" })).status).toBe(400);
		expect((await call("POST", { kind: "agent", text: "x" })).status).toBe(400);
	});

	test("DELETE clears the buffer", async () => {
		await call("POST", { kind: "agent", id: "e1", text: "hi" });
		await call("DELETE");
		const list = (await (await call("GET")).json()) as { events: unknown[] };
		expect(list.events).toEqual([]);
	});

	test("a change whose proposal does not say which model it lands on is rejected", async () => {
		const proposal = (delta: Record<string, unknown>) => ({
			id: "p",
			name: "n",
			rationale: "r",
			status: "staged",
			context: [],
			delta,
		});
		const change = (delta: Record<string, unknown>) => ({
			kind: "open-proposal-context",
			id: "e1",
			change: { id: "c", name: "c", rationale: "r", status: "staged", proposals: [proposal(delta)] },
		});
		const missing = await call("POST", change({ kind: "component-remove", componentAlias: "mailer" }));
		expect(missing.status).toBe(400);
		expect(((await missing.json()) as { error: string }).error).toContain("delta.modelId is required");
		const ok = await call("POST", change({ kind: "component-remove", modelId: "booking", componentAlias: "mailer" }));
		expect(ok.status).toBe(202);
	});

	describe("a guide that walks trails in other models must declare them up front", () => {
		// The route's model is m1.
		const guide = (extra: Record<string, unknown>, steps: Record<string, unknown>[]) => ({
			kind: "guide",
			id: "g",
			question: "q",
			steps: steps.map((s, i) => ({ id: `s${i}`, title: `${i}`, body: "b", ...s })),
			...extra,
		});
		const errorOf = async (res: Response) => ((await res.json()) as { error: string }).error;

		test("a guide over the open model needs no scope", async () => {
			expect((await call("POST", guide({}, [{ trailId: "t1" }]))).status).toBe(202);
			expect((await call("POST", guide({}, [{ modelId: "m1", trailId: "t1" }]))).status).toBe(202);
		});

		test("naming another model without a scope is rejected, pointing at scope", async () => {
			const res = await call("POST", guide({}, [{ modelId: "m2", trailId: "t9" }]));
			expect(res.status).toBe(400);
			expect(await errorOf(res)).toContain("declares no scope");
		});

		test("with a scope, every step must be one of the declared trails", async () => {
			const scope = { trails: [{ modelId: "m1", trailId: "t1" }, { modelId: "m2", trailId: "t9" }] };
			expect((await call("POST", guide({ scope }, [{ trailId: "t1" }, { modelId: "m2", trailId: "t9" }]))).status).toBe(202);
			const undeclared = await call("POST", guide({ scope }, [{ modelId: "m2", trailId: "other" }]));
			expect(undeclared.status).toBe(400);
			expect(await errorOf(undeclared)).toContain("m2/other");
		});

		test("a malformed scope is rejected", async () => {
			expect((await call("POST", guide({ scope: { trails: [] } }, [{ trailId: "t1" }]))).status).toBe(400);
			expect((await call("POST", guide({ scope: { trails: [{ modelId: "m1" }] } }, [{ trailId: "t1" }]))).status).toBe(400);
		});
	});
});
