export const config: import("astralhp").Config = {
	webroot: ["pokemonshowdown.com", "teams.pokemonshowdown.com"],
	adapter: "apache-proxy",
	trustedProxies: ["cloudflare"],
	workers: 2,
	markdownAddTargetBlank: true,
	markdownLayout: "includes/Layout.astro",
	excludePages: ["README.md"],
	urlPaths: {
		"//pokemonshowdown.com/style/": "pokemonshowdown.com/style",
		"//play.pokemonshowdown.com/": "play.pokemonshowdown.com",
		"//play.pokemonshowdown.com/config/": "config",
	},
};
