/**
 * DeploymentPullRequestsView — merged PRs for the repos of a C4 sketch.
 *
 * The sketch is the scope: its `repoKeys` decide which repos are grouped in
 * the feed, and its C4 model is shown alongside so PR activity can be read
 * against the deployment it belongs to. This is a separate view from the
 * org-level Merged PRs tab; the latter is intentionally untouched.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import { useTheme } from "@principal-ade/industry-theme";
import { C4SketchView as SketchView } from "@principal-ai/subsystems-react";
import { c4SketchChangeSubscribers, electrobun } from "../rpc";
import { useContainerDeployments } from "../useContainerDeployments";
import { useDeploymentProviders } from "../useDeploymentProviders";
import { CenteredMessage } from "../ui";
import type { C4Sketch, MergedPullRequestRepo } from "../../shared/contract";
import { MergedPullRequestsView } from "./MergedPullRequestsView";
import { resolveSketchPrScope } from "./deploymentPrScope";

export function DeploymentPullRequestsView({
	tabId,
	sketchId,
}: {
	tabId: string;
	sketchId: string;
}) {
	const { theme } = useTheme();
	const [sketch, setSketch] = useState<C4Sketch | null>(null);
	const { deployments, onOpenExternal, resourceKeys, reload } = useContainerDeployments(sketch?.model);
	const { providers, connectModal } = useDeploymentProviders(resourceKeys, reload);
	const [localRepos, setLocalRepos] = useState<readonly MergedPullRequestRepo[]>([]);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const [sketchResult, repoResult] = await Promise.all([
				electrobun.rpc!.request.getC4Sketch({ sketchId }),
				electrobun.rpc!.request.listMergedPullRequestRepos({}),
			]);
			if (!sketchResult.ok || !sketchResult.sketch) {
				setSketch(null);
				setError(sketchResult.error ?? `Sketch not found: ${sketchId}`);
				return;
			}
			setSketch(sketchResult.sketch);
			setLocalRepos(repoResult.repos ?? []);
		} catch (err) {
			setSketch(null);
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [sketchId]);

	useEffect(() => {
		void load();
	}, [load]);

	// The sketch owns the repo grouping — an edit to its repoKeys re-scopes the feed.
	useEffect(() => {
		const onChange = (payload: { sketchId: string }) => {
			if (payload.sketchId === sketchId) void load();
		};
		c4SketchChangeSubscribers.add(onChange);
		return () => {
			c4SketchChangeSubscribers.delete(onChange);
		};
	}, [load, sketchId]);

	const scope = useMemo(
		() => (sketch ? resolveSketchPrScope(sketch, localRepos) : null),
		[sketch, localRepos],
	);

	if (loading && !sketch) {
		return <CenteredMessage title="Loading deployment PRs…" />;
	}
	if (error || !sketch || !scope) {
		return <CenteredMessage title="Could not open deployment PRs" detail={error ?? undefined} />;
	}

	return (
		<div
			data-tab-id={tabId}
			style={{
				position: "absolute",
				inset: 0,
				display: "flex",
				flexDirection: "row",
				overflow: "hidden",
			}}
		>
			<div
				style={{
					flex: "1 1 0%",
					minWidth: 0,
					minHeight: 0,
					position: "relative",
					display: "flex",
					overflow: "hidden",
				}}
			>
				<SketchView
					sketch={sketch}
					persistKey={`deployment-prs-sketch-${sketch.id}`}
					deployments={deployments}
					onOpenExternal={onOpenExternal}
				providers={providers}
				/>
			</div>
			<div
				style={{
					flex: "0 0 48%",
					minWidth: 420,
					minHeight: 0,
					position: "relative",
					display: "flex",
					overflow: "hidden",
					borderLeft: `1px solid ${theme.colors.border ?? "#333"}`,
				}}
			>
				<MergedPullRequestsView scope={scope} />
			</div>
			{connectModal}
		</div>
	);
}
