/**
 * Deployment state for a C4 view: the observations for the containers it
 * draws, and the opener the cards' deployment links call.
 *
 * The React views take both as props and stay host-agnostic. Here the host is
 * Studio: observations come from the host's observation store over RPC, and a
 * link opens in the system browser rather than navigating the webview.
 */

import { useCallback, useEffect, useMemo, useState } from "react";
import type {
	C4DeploymentObservation,
	C4Model,
	C4OpenExternalRequest,
} from "@principal-ai/subsystems-react";
import { electrobun } from "./rpc";

export interface ContainerDeployments {
	/** Observations keyed by resource key; undefined until one is known. */
	deployments: ReadonlyMap<string, C4DeploymentObservation> | undefined;
	onOpenExternal: (request: C4OpenExternalRequest) => void;
	/** The resource keys the model's containers are anchored to. */
	resourceKeys: string[];
	/** Re-read the observations now (after a check wrote new ones). */
	reload: () => void;
}

/** The resource keys a model's containers are anchored to, sorted and unique. */
export function deploymentResourceKeys(model: Pick<C4Model, "nodes"> | null | undefined): string[] {
	const keys = new Set<string>();
	for (const node of model?.nodes ?? []) {
		if (node.kind === "container" && node.deployment) keys.add(node.deployment.resourceKey);
	}
	return [...keys].sort();
}

export function useContainerDeployments(
	model: Pick<C4Model, "nodes"> | null | undefined,
): ContainerDeployments {
	const keys = useMemo(() => deploymentResourceKeys(model), [model]);
	// Joined so the effect re-runs on a change of keys, not of array identity.
	const keyList = keys.join("\n");
	const [deployments, setDeployments] = useState<
		ReadonlyMap<string, C4DeploymentObservation> | undefined
	>(undefined);

	const [reloadTick, setReloadTick] = useState(0);
	const reload = useCallback(() => setReloadTick((tick) => tick + 1), []);

	useEffect(() => {
		if (!keyList) {
			setDeployments(undefined);
			return;
		}
		let cancelled = false;
		const load = async () => {
			try {
				const res = await electrobun.rpc!.request.getDeploymentObservations({
					resourceKeys: keyList.split("\n"),
				});
				if (cancelled || !res.ok) return;
				setDeployments(
					res.observations.length > 0
						? new Map(res.observations.map((o) => [o.resourceKey, o]))
						: undefined,
				);
			} catch {
				// Observations are an overlay: without them every badge is
				// configured-only, which is the truthful fallback.
			}
		};
		void load();
		// Observations are written from outside the app (tooling, or a person
		// with curl), so re-read when the window regains focus.
		const onFocus = () => void load();
		window.addEventListener("focus", onFocus);
		return () => {
			cancelled = true;
			window.removeEventListener("focus", onFocus);
		};
	}, [keyList, reloadTick]);

	const onOpenExternal = useCallback((request: C4OpenExternalRequest) => {
		void electrobun.rpc!.request.openExternal({ url: request.url });
	}, []);

	return { deployments, onOpenExternal, resourceKeys: keys, reload };
}
