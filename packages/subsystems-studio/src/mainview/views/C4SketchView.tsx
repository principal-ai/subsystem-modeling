/**
 * C4SketchView — loads one authored C4 sketch and renders it standalone.
 *
 * The React `C4SketchView` owns the header, the notes sidebar, the canvas, and
 * open-container state. This view only fetches the sketch, handles the tab's
 * loading/error states, and injects a "Copy path" header action so the user can
 * grab the sketch's on-disk location for use elsewhere in the studio.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, GitPullRequest } from "lucide-react";
import { useTheme } from "@principal-ade/industry-theme";
import { C4SketchView as SketchView } from "@principal-ai/subsystems-react";
import { electrobun } from "../rpc";
import { useContainerDeployments } from "../useContainerDeployments";
import { useDeploymentProviders } from "../useDeploymentProviders";
import { CenteredMessage } from "../ui";
import type { C4Sketch } from "../../shared/contract";

const COPIED_FEEDBACK_MS = 1500;

export function C4SketchView({
	tabId,
	sketchId,
}: {
	tabId: string;
	sketchId: string;
}) {
	const { theme } = useTheme();
	const [sketch, setSketch] = useState<C4Sketch | null>(null);
	const [path, setPath] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
	const { deployments, onOpenExternal, resourceKeys, reload } = useContainerDeployments(sketch?.model);
	const { providers, connectModal } = useDeploymentProviders(resourceKeys, reload);

	const load = useCallback(async () => {
		setLoading(true);
		setError(null);
		try {
			const res = await electrobun.rpc!.request.getC4Sketch({ sketchId });
			if (!res.ok || !res.sketch) {
				setSketch(null);
				setPath(null);
				setError(res.error ?? `Sketch not found: ${sketchId}`);
				return;
			}
			setSketch(res.sketch);
			setPath(res.path ?? null);
		} catch (err) {
			setSketch(null);
			setPath(null);
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [sketchId]);

	useEffect(() => {
		void load();
	}, [load]);

	useEffect(
		() => () => {
			if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
		},
		[],
	);

	const openDeploymentPrs = useCallback(async () => {
		try {
			await electrobun.rpc!.request.openDeploymentPullRequestsTab({ sketchId });
		} catch {
			// Opening a tab is best-effort; the sketch view stays usable.
		}
	}, [sketchId]);

	const copyPath = useCallback(async () => {
		if (!path) return;
		try {
			const res = await electrobun.rpc!.request.writeClipboard({ text: path });
			if (!res.ok) return;
			setCopied(true);
			if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
			copyTimerRef.current = setTimeout(
				() => setCopied(false),
				COPIED_FEEDBACK_MS,
			);
		} catch {
			// clipboard may be denied — fail quietly
		}
	}, [path]);

	if (loading && !sketch) {
		return <CenteredMessage title="Loading C4 sketch…" />;
	}
	if (error) {
		return <CenteredMessage title="Could not open C4 sketch" detail={error} />;
	}
	if (!sketch) return null;

	return (
		<div
			data-tab-id={tabId}
			style={{ width: "100%", height: "100%", display: "flex" }}
		>
			<SketchView
				sketch={sketch}
				persistKey={`c4-sketch-notes-${sketch.id}`}
				deployments={deployments}
				onOpenExternal={onOpenExternal}
				providers={providers}
				headerActions={
					<>
						<button
							type="button"
							title="Merged PRs for this sketch's repos"
							aria-label="Open deployment PRs"
							onClick={() => void openDeploymentPrs()}
							style={{
								display: "inline-flex",
								alignItems: "center",
								justifyContent: "center",
								gap: 6,
								height: 34,
								padding: "0 10px",
								borderRadius: 6,
								border: `1px solid color-mix(in srgb, ${theme.colors.primary} 40%, transparent)`,
								background: theme.colors.backgroundSelected,
								color: theme.colors.primaryText,
								font: "inherit",
								fontSize: theme.fontSizes[1],
								cursor: "pointer",
							}}
						>
							<GitPullRequest size={14} aria-hidden="true" />
							Deployment PRs
						</button>
						{path ? (
							<button
								type="button"
								onClick={() => void copyPath()}
								title={
									copied ? "Copied to clipboard" : `Copy path: ${path}`
								}
								aria-label={copied ? "Path copied" : "Copy sketch path"}
								style={{
									display: "inline-flex",
									alignItems: "center",
									justifyContent: "center",
									gap: 6,
									height: 34,
									padding: "0 10px",
									borderRadius: 6,
									border: `1px solid ${theme.colors.border}`,
									background: "transparent",
									color: copied
										? theme.colors.success
										: theme.colors.textSecondary,
									font: "inherit",
									fontSize: theme.fontSizes[1],
									cursor: "pointer",
								}}
							>
								{copied ? (
									<Check size={14} aria-hidden="true" />
								) : (
									<Copy size={14} aria-hidden="true" />
								)}
								{copied ? "Copied" : "Copy path"}
							</button>
						) : null}
					</>
				}
			/>
			{connectModal}
		</div>
	);
}
