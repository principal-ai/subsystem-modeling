/**
 * Providers Studio can check live, and what a person needs to connect one.
 * Shared by the host (which verifies and stores the credential) and the
 * renderer (which shows where to create it).
 */

export const DEPLOYMENT_PROVIDERS = ["cloudflare", "neon"] as const;
export type DeploymentProvider = (typeof DEPLOYMENT_PROVIDERS)[number];

export function isDeploymentProvider(value: unknown): value is DeploymentProvider {
	return DEPLOYMENT_PROVIDERS.includes(value as DeploymentProvider);
}

export interface ProviderSetup {
	name: string;
	/** Where the credential is created. */
	tokenUrl: string;
	/** What to grant it, as the provider's own UI names it. Empty when the provider has no scopes to choose. */
	permissions: string[];
	/** How to make the credential, when there are no permissions to list. */
	howTo?: string;
	/** A ready-made read-only template on the provider's token page, if any. */
	template?: string;
	/** What Studio does with it, in a sentence. */
	reads: string;
}

export const PROVIDER_SETUP: Record<DeploymentProvider, ProviderSetup> = {
	cloudflare: {
		name: "Cloudflare",
		tokenUrl: "https://dash.cloudflare.com/profile/api-tokens",
		permissions: [
			"Workers Scripts · Read",
			"Workers R2 Storage · Read",
			"Workers KV Storage · Read",
			"D1 · Read",
			"Queues · Read",
			"Containers · Read",
		],
		template: "Read all resources",
		reads: "Studio only reads: whether each declared Worker, bucket, database, namespace, queue and container exists, and a Worker's URL and latest version.",
	},
	neon: {
		name: "Neon",
		tokenUrl: "https://console.neon.tech/app/settings/api-keys",
		permissions: [],
		howTo: "Create an API key. Neon keys have no read-only scope; a project-scoped key is the narrowest, and reaches one project only.",
		reads: "Studio only reads: whether each declared Neon project or database exists.",
	},
};
