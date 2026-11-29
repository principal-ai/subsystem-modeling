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
});
