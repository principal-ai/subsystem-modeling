/**
 * Provider connections for a C4 view: the status strip's data, and the
 * connect dialog it opens.
 *
 * The React views only know "connected or not" and two callbacks. Everything
 * about the credential — where to create it, the dialog, the keychain — is
 * Studio's, and stays on this side of the prop boundary.
 */

import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import type { C4ProviderControls, C4ProviderStatus } from "@principal-ai/subsystems-react";
import { PROVIDER_SETUP, isDeploymentProvider } from "../shared/deploymentProviders";
import { ConnectProviderModal } from "./components/ConnectProviderModal";
import { electrobun } from "./rpc";

export interface DeploymentProviders {
	/** Controls for the containers list; undefined until statuses are known. */
	providers: C4ProviderControls | undefined;
	/** The connect dialog, when open. Render it anywhere in the view. */
	connectModal: ReactNode;
}

export function useDeploymentProviders(
	/** The resource keys the view draws; a check looks at exactly these. */
	resourceKeys: readonly string[],
	/** Re-read observations after a check wrote new ones. */
	reloadObservations: () => void,
): DeploymentProviders {
	const [status, setStatus] = useState<Map<string, C4ProviderStatus> | undefined>(undefined);
	const [connecting, setConnecting] = useState<string | null>(null);
	const keyList = resourceKeys.join("\n");

	const loadStatus = useCallback(async () => {
		try {
			const res = await electrobun.rpc!.request.getDeploymentProviders({});
			if (!res.ok) return;
			setStatus((prev) => {
				const next = new Map<string, C4ProviderStatus>();
				for (const p of res.providers) {
					next.set(p.provider, {
						connected: p.connected,
						...(p.account ? { account: p.account } : {}),
						...(p.checkedAt ? { checkedAt: p.checkedAt } : {}),
						...(p.error ? { error: p.error } : {}),
						...(prev?.get(p.provider)?.checking ? { checking: true } : {}),
					});
				}
				return next;
			});
		} catch {
			// No statuses: the strip is simply not drawn.
		}
	}, []);

	useEffect(() => {
		void loadStatus();
		// A connection can be made from outside the app (an agent, over HTTP).
		const onFocus = () => void loadStatus();
		window.addEventListener("focus", onFocus);
		return () => window.removeEventListener("focus", onFocus);
	}, [loadStatus]);

	const check = useCallback(
		async (provider: string) => {
			const keys = keyList.split("\n").filter((key) => key.startsWith(`${provider}:`));
			if (keys.length === 0) return;
			setStatus((prev) => {
				const next = new Map(prev);
				const current = next.get(provider);
				if (current) next.set(provider, { ...current, checking: true });
				return next;
			});
			try {
				await electrobun.rpc!.request.checkDeployments({ resourceKeys: keys });
			} catch {
				// The status reload below reports what the host recorded.
			}
			setStatus((prev) => {
				const next = new Map(prev);
				const current = next.get(provider);
				if (current) {
					const { checking: _checking, ...rest } = current;
					next.set(provider, rest);
				}
				return next;
			});
			await loadStatus();
			reloadObservations();
		},
		[keyList, loadStatus, reloadObservations],
	);

	const providers = useMemo<C4ProviderControls | undefined>(
		() =>
			status
				? { status, onConnect: (provider: string) => setConnecting(provider),
						onCheck: (provider: string) => void check(provider),
						onDisconnect: (provider: string) =>
							void electrobun
								.rpc!.request.disconnectDeploymentProvider({ provider })
								.then(() => loadStatus()), }
				: undefined,
		[status, check],
	);

	const connectModal =
		connecting && isDeploymentProvider(connecting) ? (
			<ConnectProviderModal
				setup={PROVIDER_SETUP[connecting]}
				onOpenTokenPage={() =>
					void electrobun.rpc!.request.openExternal({ url: PROVIDER_SETUP[connecting].tokenUrl })
				}
				onSubmit={async ({ token, accountId }) => {
					const res = await electrobun.rpc!.request.connectDeploymentProvider({
						provider: connecting,
						token,
						...(accountId ? { accountId } : {}),
					});
					if (res.ok) {
						await loadStatus();
						// Connecting is asking "is it live?" — answer straight away.
						void check(connecting);
					}
					return {
						ok: res.ok,
						...(res.error ? { error: res.error } : {}),
						...(res.accounts ? { accounts: res.accounts } : {}),
					};
				}}
				onClose={() => setConnecting(null)}
			/>
		) : null;

	return { providers, connectModal };
}
