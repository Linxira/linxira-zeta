import type { PluginManager } from "./manager";
import type { MarketplaceManager } from "./marketplace/manager";

/** Find the one installed marketplace id a bare plugin name refers to. */
function marketplaceIdForBareName(bareName: string, marketplaceIds: ReadonlySet<string>): string | undefined {
	const matches = [...new Set([...marketplaceIds].filter(id => id.slice(0, id.lastIndexOf("@")) === bareName))];
	if (matches.length > 1) {
		throw new Error(
			`${bareName} is installed from ${matches.length} marketplaces. Qualify it: ${matches.join(", ")}`,
		);
	}
	return matches[0];
}

/** Toggle an installed marketplace or npm plugin using the same precedence as the CLI. */
export async function setInstalledPluginEnabled(
	name: string,
	options: {
		enabled: boolean;
		scope?: "user" | "project";
		marketplaceIds: ReadonlySet<string>;
		marketplace: MarketplaceManager;
		npm: PluginManager;
	},
): Promise<void> {
	let target = name;
	if (!options.marketplaceIds.has(target)) {
		let npmOwnsName = false;
		try {
			npmOwnsName = (await options.npm.getPlugin(name)) !== undefined;
		} catch {
			// An unreadable runtime root should not hide a valid marketplace id.
		}
		if (!npmOwnsName) {
			const resolved = marketplaceIdForBareName(name, options.marketplaceIds);
			if (resolved !== undefined) target = resolved;
		}
	}
	if (options.marketplaceIds.has(target)) {
		await options.marketplace.setPluginEnabled(target, options.enabled, options.scope);
	} else {
		await options.npm.setEnabled(name, options.enabled);
	}
}
