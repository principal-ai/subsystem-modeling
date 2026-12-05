/**
 * ConnectProviderModal — hand Studio a read-only credential for a hosting
 * provider, so it can say which declared containers are actually running.
 *
 * Presentational: the caller verifies and stores the token. The field is a
 * password input and the value is dropped as soon as the dialog closes; the
 * host keeps it in the OS keychain and never sends it back.
 */

import { useState } from "react";
import { ExternalLink, KeyRound } from "lucide-react";
import { useTheme } from "@principal-ade/industry-theme";
import type { ProviderSetup } from "../../shared/deploymentProviders";
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from "./Modal";

export interface ConnectProviderResult {
	ok: boolean;
	error?: string;
	/** Present when the token sees several accounts and one must be chosen. */
	accounts?: Array<{ id: string; name: string }>;
}

export function ConnectProviderModal({
	setup,
	onOpenTokenPage,
	onSubmit,
	onClose,
}: {
	setup: ProviderSetup;
	/** Open the provider's token page in the system browser. */
	onOpenTokenPage: () => void;
	/** Verify and store. Resolves ok to close, or with why not. */
	onSubmit: (input: { token: string; accountId?: string }) => Promise<ConnectProviderResult>;
	onClose: () => void;
}) {
	const { theme } = useTheme();
	const muted = theme.colors.textMuted ?? theme.colors.textSecondary;
	const [token, setToken] = useState("");
	const [accountId, setAccountId] = useState("");
	const [accounts, setAccounts] = useState<Array<{ id: string; name: string }> | null>(null);
	const [needsAccountId, setNeedsAccountId] = useState(false);
	const [busy, setBusy] = useState(false);
	const [error, setError] = useState<string | null>(null);

	const submit = async () => {
		if (!token.trim() || busy) return;
		setBusy(true);
		setError(null);
		try {
			const result = await onSubmit({
				token: token.trim(),
				...(accountId.trim() ? { accountId: accountId.trim() } : {}),
			});
			if (result.ok) {
				onClose();
				return;
			}
			if (result.accounts && result.accounts.length > 0) {
				setAccounts(result.accounts);
				setAccountId((current) => current || result.accounts![0]!.id);
			} else if (/account id/i.test(result.error ?? "")) {
				setNeedsAccountId(true);
			}
			setError(result.error ?? "Could not connect.");
		} catch (err) {
			setError(err instanceof Error ? err.message : String(err));
		} finally {
			setBusy(false);
		}
	};

	const fieldStyle = {
		width: "100%",
		boxSizing: "border-box" as const,
		height: 34,
		padding: "0 10px",
		borderRadius: 6,
		border: `1px solid ${theme.colors.border}`,
		background: theme.colors.background,
		color: theme.colors.text,
		fontFamily: theme.fonts.monospace,
		fontSize: theme.fontSizes[1],
	};
	const stepLabel = {
		display: "block",
		marginBottom: 6,
		fontSize: theme.fontSizes[1],
		fontWeight: 600,
	};

	return (
		<Modal ariaLabel={`Connect ${setup.name}`} onClose={busy ? undefined : onClose} width={460}>
			<ModalHeader
				icon={KeyRound}
				title={`Connect ${setup.name}`}
				onClose={onClose}
				closeDisabled={busy}
			/>
			<ModalBody>
				<p style={{ margin: "0 0 16px", color: theme.colors.textSecondary }}>{setup.reads}</p>

				<div style={{ marginBottom: 18 }}>
					<span style={stepLabel}>
						{setup.howTo ? "1. Create an API key" : "1. Create a read-only token"}
					</span>
					<p style={{ margin: "0 0 8px", color: muted, fontSize: theme.fontSizes[1] }}>
						{setup.howTo
							? setup.howTo
							: setup.template
							? `Quickest: the "${setup.template}" template. Narrowest: a custom token with read access to only what you declared (${setup.permissions.join(", ")}).`
							: `Use a custom token with only: ${setup.permissions.join(", ")}.`}
					</p>
					<ModalButton icon={ExternalLink} onClick={onOpenTokenPage}>
						Open {setup.name} tokens
					</ModalButton>
				</div>

				<label style={{ display: "block", marginBottom: accounts || needsAccountId ? 14 : 0 }}>
					<span style={stepLabel}>2. Paste it here</span>
					<input
						type="password"
						autoComplete="off"
						spellCheck={false}
						autoFocus
						value={token}
						placeholder="API token"
						disabled={busy}
						onChange={(e) => setToken(e.target.value)}
						onKeyDown={(e) => {
							if (e.key === "Enter") void submit();
						}}
						style={fieldStyle}
					/>
				</label>

				{accounts ? (
					<label style={{ display: "block" }}>
						<span style={stepLabel}>Account</span>
						<select
							value={accountId}
							disabled={busy}
							onChange={(e) => setAccountId(e.target.value)}
							style={fieldStyle}
						>
							{accounts.map((account) => (
								<option key={account.id} value={account.id}>
									{account.name}
								</option>
							))}
						</select>
					</label>
				) : needsAccountId ? (
					<label style={{ display: "block" }}>
						<span style={stepLabel}>Account id</span>
						<input
							type="text"
							autoComplete="off"
							spellCheck={false}
							value={accountId}
							placeholder="Account or organization id"
							disabled={busy}
							onChange={(e) => setAccountId(e.target.value)}
							style={fieldStyle}
						/>
					</label>
				) : null}

				{error && (
					<p
						role="alert"
						style={{
							margin: "12px 0 0",
							color: theme.colors.error ?? "#e5534b",
							fontSize: theme.fontSizes[1],
						}}
					>
						{error}
					</p>
				)}
				<p style={{ margin: "14px 0 0", color: muted, fontSize: theme.fontSizes[0] }}>
					Stored in your system keychain. Studio never writes it to a file or shows it again.
				</p>
			</ModalBody>
			<ModalFooter>
				<ModalButton onClick={onClose} disabled={busy}>
					Cancel
				</ModalButton>
				<ModalButton variant="primary" busy={busy} disabled={!token.trim()} onClick={() => void submit()}>
					Verify and connect
				</ModalButton>
			</ModalFooter>
		</Modal>
	);
}
