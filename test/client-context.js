const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

exports.createClientContext = function (files) {
	const historyChanges = [];
	const context = vm.createContext({
		Config: {routes: {}, defaultserver: {}, testclient: true},
		WebSocket: class {},
		setInterval() {},
		setTimeout() {},
		preact: require('preact'),
		navigator: {userAgent: '', platform: '', language: 'en'},
		location: {pathname: '/'},
		history: {
			replaceState(state, title, url) { historyChanges.push(['replace', url]); },
			pushState(state, title, url) { historyChanges.push(['push', url]); },
		},
		document: {
			location: {}, querySelector() {}, getElementById() {},
			documentElement: {clientWidth: 900, clientHeight: 700},
		},
		addEventListener() {},
	});
	context.window = context;
	for (const file of ['battle-dex', 'client-core', 'client-main', 'panels', ...files]) {
		const filename = path.resolve(__dirname, `../play.pokemonshowdown.com/js/${file}.js`);
		vm.runInContext(fs.readFileSync(filename, 'utf8'), context, {filename});
	}
	return {context, historyChanges};
};
