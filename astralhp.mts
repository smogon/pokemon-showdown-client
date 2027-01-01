export const config: import("astralhp").Config = {
	webroot: [
		{ webroot: "pokemonshowdown.com", markdownLayout: "includes/Layout.astro" },
		"play.pokemonshowdown.com",
		"replay.pokemonshowdown.com",
		"teams.pokemonshowdown.com",
	],
	adapter: "apache-proxy",
	trustedProxies: ["cloudflare"],
	workers: 2,
	markdownAddTargetBlank: true,
	markdownLayout: "includes/SubdomainMarkdown.astro",
	excludePages: ["README.md", "caches"],
	urlPaths: {
		"//pokemonshowdown.com/style/": "pokemonshowdown.com/style",
		"//play.pokemonshowdown.com/config/": "config",
		"//play.pokemonshowdown.com/data/": "play.pokemonshowdown.com/data",
		"//play.pokemonshowdown.com/js/": "play.pokemonshowdown.com/js",
		"//play.pokemonshowdown.com/style/": "play.pokemonshowdown.com/style",
	},
};
