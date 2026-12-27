/**
 * External-agent credential broker (ADR-0214). Settings and task calls carry
 * credential references only; the concrete key is resolved through the
 * existing AuthStorage (and therefore auth-broker/auth-gateway layers) and
 * injected into this launch's private environment. No key is copied into an
 * agent's config files and no ambient environment is forwarded.
 */
import type { ExternalAgentCatalogEntry } from "./catalog";

export class ExternalAgentAuthError extends Error {
	constructor(
		message: string,
		readonly agentId: string,
	) {
		super(message);
		this.name = "ExternalAgentAuthError";
	}
}

/** Minimal credential lookup used by the broker; AuthStorage satisfies it. */
export interface ExternalAgentCredentialBroker {
	resolve(provider: string): Promise<string | undefined>;
}

/** Minimal AuthStorage surface needed for credential references. */
export interface AuthStorageLike {
	getApiKey(provider: string, sessionId?: string, options?: unknown): Promise<string | undefined>;
}

export function createExternalAgentCredentialBroker(storage: AuthStorageLike): ExternalAgentCredentialBroker {
	return {
		resolve: async provider => {
			const key = await storage.getApiKey(provider);
			return typeof key === "string" && key.length > 0 ? key : undefined;
		},
	};
}

export interface ExternalAgentGatewayTarget {
	/** Base URL of Zeta's auth-gateway (central credential path). */
	readonly url: string;
	/** Optional bearer token for the auth-gateway. */
	readonly token?: string;
}

export interface ResolveExternalAgentEnvOptions {
	readonly broker?: ExternalAgentCredentialBroker;
	/** Point the agent at the auth-gateway instead of exposing a provider API key. */
	readonly gateway?: ExternalAgentGatewayTarget;
	/** Config env references: envVar → `auth:<provider>` (literal secrets are rejected). */
	readonly envRefs?: Readonly<Record<string, string>>;
}

export interface ResolvedExternalAgentEnv {
	/** Private environment for this launch only; never derived from `process.env`. */
	readonly env: Record<string, string>;
	/** Providers that supplied a credential reference. */
	readonly resolvedProviders: string[];
}

async function resolveProvider(
	broker: ExternalAgentCredentialBroker | undefined,
	providers: readonly string[],
): Promise<{ value?: string; provider?: string }> {
	if (!broker) return {};
	for (const provider of providers) {
		const value = await broker.resolve(provider);
		if (value) return { value, provider };
	}
	return {};
}

/**
 * Resolve only the environment the selected agent needs. Providers are tried
 * in catalog order; a gateway target overrides the base URL and token env
 * rather than leaking a raw API key to the agent.
 */
export async function resolveExternalAgentEnv(
	entry: ExternalAgentCatalogEntry,
	options: ResolveExternalAgentEnvOptions = {},
): Promise<ResolvedExternalAgentEnv> {
	const env: Record<string, string> = {};
	const resolvedProviders: string[] = [];
	const gateway = options.gateway;
	for (const ref of entry.envRefs) {
		const { value, provider } = await resolveProvider(options.broker, ref.providers);
		if (!value) {
			if (ref.required) {
				throw new ExternalAgentAuthError(
					`${entry.name} requires a credential for ${ref.providers.join(" or ")}; sign in or configure it in Zeta auth settings.`,
					entry.id,
				);
			}
			continue;
		}
		env[ref.envVar] = value;
		if (provider && !resolvedProviders.includes(provider)) resolvedProviders.push(provider);
	}
	if (gateway?.url && entry.gatewayEnv) {
		env[entry.gatewayEnv.baseUrlEnv] = gateway.url;
		if (entry.gatewayEnv.tokenEnv && gateway.token) {
			env[entry.gatewayEnv.tokenEnv] = gateway.token;
		}
	}
	for (const [envVar, ref] of Object.entries(options.envRefs ?? {})) {
		if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(envVar)) {
			throw new ExternalAgentAuthError(`Invalid environment reference name "${envVar}".`, entry.id);
		}
		if (!ref.startsWith("auth:")) {
			throw new ExternalAgentAuthError(
				`Env reference ${envVar} must be an auth provider reference (auth:<provider>), not a literal secret.`,
				entry.id,
			);
		}
		const provider = ref.slice("auth:".length).trim();
		if (!provider) {
			throw new ExternalAgentAuthError(`Env reference ${envVar} has an empty auth provider.`, entry.id);
		}
		const value = await options.broker?.resolve(provider);
		if (!value) {
			throw new ExternalAgentAuthError(
				`No credential available for env reference ${envVar} (auth:${provider}).`,
				entry.id,
			);
		}
		env[envVar] = value;
		if (!resolvedProviders.includes(provider)) resolvedProviders.push(provider);
	}
	return { env, resolvedProviders };
}
