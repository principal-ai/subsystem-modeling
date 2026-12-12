/**
 * PackageGraphView — loads one stored package graph and renders it.
 *
 * The React `PackageGraph` owns the canvas, the filters and the detail panel.
 * This view fetches the record, handles the tab's loading/error states, and
 * says where and when the manifests were read — the graph is a reading of
 * files, so its age is part of what it shows. It reloads when the record is
 * replaced by a new scan.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import { useTheme } from "@principal-ade/industry-theme";
import { PackageGraph } from "@principal-ai/subsystems-react";
import { electrobun, packageGraphChangeSubscribers } from "../rpc";
import { CenteredMessage } from "../ui";
import type { StoredPackageGraph } from "../../shared/contract";

const COPIED_FEEDBACK_MS = 1500;

/** "3 minutes ago", "2 days ago" — coarse on purpose. */
export function scannedAgo(scannedAt: string, now: number = Date.now()): string {
	const at = Date.parse(scannedAt);
	if (Number.isNaN(at)) return "at an unknown time";
	const seconds = Math.max(0, Math.round((now - at) / 1000));
	if (seconds < 60) return "just now";
	const steps: Array<[unit: string, size: number]> = [
		["minute", 60],
		["hour", 60 * 60],
		["day", 60 * 60 * 24],
	];
	let label = "";
	for (const [unit, size] of steps) {
		const count = Math.floor(seconds / size);
		if (count >= 1) label = `${count} ${unit}${count === 1 ? "" : "s"} ago`;
	}
	return label;
}

export function PackageGraphView({
	tabId,
	packageGraphId,
}: {
	tabId: string;
	packageGraphId: string;
}) {
	const { theme } = useTheme();
	const [graph, setGraph] = useState<StoredPackageGraph | null>(null);
	const [loading, setLoading] = useState(true);
	const [error, setError] = useState<string | null>(null);
	const [copied, setCopied] = useState(false);
	const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

	const load = useCallback(async () => {
		setError(null);
		try {
			const res = await electrobun.rpc!.request.getPackageGraph({ packageGraphId });
			if (!res.ok || !res.packageGraph) {
				setGraph(null);
				setError(res.error ?? `Package graph not found: ${packageGraphId}`);
				return;
			}
			setGraph(res.packageGraph);
		} catch (err) {
			setGraph(null);
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setLoading(false);
		}
	}, [packageGraphId]);

	useEffect(() => {
		setLoading(true);
		void load();
	}, [load]);

	// A rescan replaces the record in place and keeps its id.
	useEffect(() => {
		const onChange = (payload: { packageGraphId: string; reason: string }) => {
			if (payload.packageGraphId === packageGraphId && payload.reason !== "deleted") void load();
		};
		packageGraphChangeSubscribers.add(onChange);
		return () => {
			packageGraphChangeSubscribers.delete(onChange);
		};
	}, [packageGraphId, load]);

	useEffect(
		() => () => {
			if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
		},
		[],
	);

	const rescanCommand = graph?.repoPath
		? `npx -y @principal-ai/principal-studio-cli package-graph create ${JSON.stringify(graph.repoPath)}`
		: null;

	const copyRescan = useCallback(async () => {
		if (!rescanCommand) return;
		try {
			const res = await electrobun.rpc!.request.writeClipboard({ text: rescanCommand });
			if (!res.ok) return;
			setCopied(true);
			if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
			copyTimerRef.current = setTimeout(() => setCopied(false), COPIED_FEEDBACK_MS);
		} catch {
			// clipboard may be denied — fail quietly
		}
	}, [rescanCommand]);

	if (loading && !graph) return <CenteredMessage title="Loading package graph…" />;
	if (error) return <CenteredMessage title="Could not open package graph" detail={error} />;
	if (!graph) return null;

	return (
		<div
			data-tab-id={tabId}
			style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column" }}
		>
			<div style={{ flex: 1, minHeight: 0 }}>
				<PackageGraph model={{ ...graph.model, title: graph.title }} />
			</div>
			<div
				style={{
					display: "flex",
					alignItems: "center",
					gap: 10,
					padding: "6px 12px",
					borderTop: `1px solid ${theme.colors.border}`,
					background: theme.colors.background,
					color: theme.colors.textSecondary,
					fontFamily: theme.fonts.monospace,
					fontSize: theme.fontSizes[0],
				}}
			>
				<span title={new Date(graph.scannedAt).toLocaleString()}>
					Read from manifests {scannedAgo(graph.scannedAt)}
				</span>
				{graph.repoPath ? (
					<span
						title={graph.repoPath}
						style={{
							minWidth: 0,
							flex: 1,
							overflow: "hidden",
							textOverflow: "ellipsis",
							whiteSpace: "nowrap",
							direction: "rtl",
							textAlign: "left",
						}}
					>
						{graph.repoPath}
					</span>
				) : (
					<span style={{ flex: 1 }} />
				)}
				{rescanCommand ? (
					<button
						type="button"
						onClick={() => void copyRescan()}
						title={copied ? "Copied to clipboard" : rescanCommand}
						style={{
							display: "inline-flex",
							alignItems: "center",
							gap: 6,
							padding: "3px 8px",
							borderRadius: 6,
							border: `1px solid ${theme.colors.border}`,
							background: "transparent",
							color: copied ? theme.colors.success : theme.colors.textSecondary,
							font: "inherit",
							cursor: "pointer",
						}}
					>
						{copied ? <Check size={12} aria-hidden="true" /> : <Copy size={12} aria-hidden="true" />}
						{copied ? "Copied" : "Copy rescan command"}
					</button>
				) : null}
			</div>
		</div>
	);
}
