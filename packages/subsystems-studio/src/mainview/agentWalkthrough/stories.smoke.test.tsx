/**
 * Every walkthrough story renders to static HTML without throwing. A cheap guard: it catches a
 * story whose args or fixtures no longer fit the components. The tab stories only reach their
 * initial "Loading model…" state this way (their events arrive through effects), so the scripts
 * are also exercised end to end in `fixtures.test.ts`.
 */
import { describe, expect, mock, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { ThemeProvider, slateNeonTheme } from "@principal-ade/industry-theme";

// The real rpc module builds an Electroview at import; use the Storybook mock, as Storybook does.
const MOCK = "../../../.storybook/mocks/rpc";
mock.module(new URL("../rpc.ts", import.meta.url).pathname, () => require(MOCK));

const files = [
	["Overview", () => import("./AgentOverviewPanel.stories")],
	["Proposal Context", () => import("./ProposalContextView.stories")],
	["Tab", () => import("./AgentWalkthroughView.stories")],
] as const;

for (const [group, load] of files) {
	describe(group, async () => {
		const mod = (await load()) as Record<string, any>;
		const meta = mod["default"];
		for (const [name, story] of Object.entries(mod)) {
			if (name === "default") continue;
			test(name, () => {
				const args = { ...(meta.args ?? {}), ...((story as any).args ?? {}) };
				const html = renderToStaticMarkup(
					createElement(ThemeProvider, {
						theme: slateNeonTheme,
						children: createElement(meta.component, args),
					}),
				);
				expect(html.length).toBeGreaterThan(0);
			});
		}
	});
}
