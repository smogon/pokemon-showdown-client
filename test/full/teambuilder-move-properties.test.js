const assert = require('node:assert/strict');
const {describe, it} = require('node:test');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {createClientContext} = require('../client-context');
const {Dex: ServerDex} = require('../../caches/pokemon-showdown/dist/sim/dex');
const {context} = createClientContext(['battle-dex-search', 'battle-searchresults']);
for (const [file, key] of [
	['pokedex', 'BattlePokedex'], ['aliases', 'BattleAliases'], ['moves', 'BattleMovedex'], ['abilities', 'BattleAbilities'],
	['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable'],
]) {
	context[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
Object.assign(context, require('../../play.pokemonshowdown.com/data/search-index'));
context.BattleText = {en: require('../../play.pokemonshowdown.com/data/text/en').BattleText};
context.BattleLog = {escapeHTML: text => String(text)};
context.jQuery = {};
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../play.pokemonshowdown.com/src/oldclient/search.js'), 'utf8'), context);
const {DexSearch} = context;
const plain = value => JSON.parse(JSON.stringify(value));
const properties = ['contact', 'punch', 'bite', 'sound', 'pulse', 'slicing', 'wind', 'recovery'];

describe('Move property filters', () => {
	it('uses the simulator flags in each generation and Champions, including negation', () => {
		for (const mod of ['gen1', 'gen2', 'gen3', 'gen4', 'gen5', 'gen6', 'gen7', 'gen8', 'gen9', 'champions']) {
			const server = ServerDex.mod(mod);
			const search = new DexSearch('move', mod === 'champions' ? 'gen9championsalmostanyability' : `${mod}ou`, 'charizard');
			for (const move of server.moves.all()) {
				if (move.gen > server.gen) continue;
				for (const property of properties) {
					const expected = !!move.flags[property === 'recovery' ? 'heal' : property];
					assert.equal(search.typedSearch.filter(['move', move.id], [['moveflag', property]]), expected,
						`${mod}: ${move.name}, ${property}`);
					assert.equal(search.typedSearch.filter(['move', move.id], [['!moveflag', property]]), !expected,
						`${mod}: ${move.name}, !${property}`);
				}
			}
		}
	});

	it('matches aliases before fuzzy search and stores canonical filter chips', () => {
		for (const [query, id] of [
			['contact', 'contact'], ['punching', 'punch'], ['biting', 'bite'],
			['sound', 'sound'], ['pulse', 'pulse'], ['slice', 'slicing'], ['wind', 'wind'],
			['recovery', 'recovery'], ['heal', 'recovery'], ['healing', 'recovery'],
		]) {
			for (const negated of ['', '!']) {
				const search = new DexSearch('move', 'gen9ou', 'charizard');
				search.find(negated + query);
				assert.equal(search.results[0][1], 'Move Properties');
				assert.deepEqual(plain(search.results[1]), ['moveflag', id]);
				assert.equal(search.exactMatch, true, query);
				assert(!search.results.some(row => row[0] === 'html'), query);
				assert.equal(search.selectResult(), null);
				assert.deepEqual(plain(search.filters), [[negated + 'moveflag', id]]);
				assert.equal(search.getFilterName(negated + 'moveflag', id), negated + search.getMovePropertyName(id));
				search.find('');
				const moves = search.results.filter(row => row[0] === 'move');
				assert(moves.length > 0);
				assert(moves.every(row => search.typedSearch.filter(row, search.filters)));
				assert(search.removeFilter());
				assert.equal(search.filters, null);
			}
		}
	});

	it('includes draining and recovery moves using the same Triage flag as the userscript', () => {
		const search = new DexSearch('move', 'gen9ou');
		for (const id of ['drainpunch', 'gigadrain', 'recover', 'rest', 'roost', 'drainingkiss']) {
			assert(search.typedSearch.filter(['move', id], [['moveflag', 'recovery']]), id);
		}
		assert(!search.typedSearch.filter(['move', 'earthquake'], [['moveflag', 'recovery']]));
	});

	it('combines with native filters, priority sorting and move legality without changing the set', () => {
		const set = {species: 'Charizard', item: 'Leftovers', ability: 'Blaze', moves: ['Flamethrower']};
		const before = plain(set);
		const search = new DexSearch('move', 'gen9ou', set);
		search.find('punch');
		search.selectResult();
		search.addFilter(['type', 'Ice']);
		search.addFilter(['category', 'Physical']);
		search.toggleSort('priority');
		search.find('');
		const moves = search.results.filter(row => row[0] === 'move');
		assert(moves.some(row => row[1] === 'icepunch'));
		assert(moves.every(row => search.dex.moves.get(row[1]).type === 'Ice' && search.dex.moves.get(row[1]).flags.punch));
		assert.equal(search.illegalLabel('icepunch'), 'Illegal');
		assert(search.results.some(row => row[0] === 'header' && row[1] === 'Illegal results'));
		assert.deepEqual(plain(set), before);
		assert.equal(search.addFilter(['moveflag', 'nonexistent']), false);
	});

	it('covers the rest of the reference property families, including callback-based effects', () => {
		const search = new DexSearch('move', 'gen9ou', 'corviknight');
		for (const [property, yes, no] of [
			['multihit', 'surgingstrikes', 'tackle'], ['technician', 'machpunch', 'counter'],
			['sf', 'thunderbolt', 'swordsdance'], ['recoil', 'steelbeam', 'thunderbolt'],
			['stab', 'hurricane', 'flamethrower'], ['crit', 'flowertrick', 'tackle'], ['dance', 'dragondance', 'tackle'],
			['priority', 'quickattack', 'trickroom'], ['phaze', 'dragontail', 'uturn'],
			['boostsstats', 'growth', 'tackle'], ['lowersstats', 'armorcannon', 'swordsdance'],
			['lowerstargetstats', 'partingshot', 'closecombat'], ['bullet', 'shadowball', 'psychic'],
			['powder', 'spore', 'hypnosis'], ['removal', 'tidyup', 'stealthrock'], ['hazards', 'ceaselessedge', 'rapidspin'],
			['pivot', 'uturn', 'revivalblessing'], ['trapping', 'spiritshackle', 'uturn'],
			['selfko', 'healingwish', 'recover'],
			['burn', 'triattack', 'rest'], ['paralyze', 'thunderbolt', 'rest'], ['sleep', 'yawn', 'rest'],
			['poison', 'direclaw', 'rest'], ['freeze', 'triattack', 'rest'],
			['bypass', 'hypervoice', 'tackle'],
			['spread', 'earthquake', 'tackle'],
		]) {
			assert(search.typedSearch.filter(['move', yes], [['moveflag', property]]), `${property}: ${yes}`);
			assert(!search.typedSearch.filter(['move', no], [['moveflag', property]]), `${property}: ${no}`);
		}
		const old = new DexSearch('move', 'gen1ou', 'porygon');
		assert(!old.typedSearch.filter(['move', 'triattack'], [['moveflag', 'burn']]));
	});

	it('updates STAB when Camomons typing changes and identifies added STABmons moves', () => {
		const set = {species: 'Dragonite', item: 'Leftovers', moves: ['Extreme Speed', 'Earthquake']};
		const search = new DexSearch('move', 'gen9camomons', set);
		assert(search.typedSearch.filter(['move', 'tackle'], [['moveflag', 'stab']]));
		assert(!search.typedSearch.filter(['move', 'hurricane'], [['moveflag', 'stab']]));
		set.moves[0] = 'Hurricane';
		assert(search.typedSearch.filter(['move', 'hurricane'], [['moveflag', 'stab']]));
		const stabmons = new DexSearch('move', 'gen9stabmons', 'scizor');
		stabmons.find('new');
		assert(stabmons.results.some(row => row[0] === 'moveflag' && row[1] === 'new'));
		stabmons.selectResult();
		stabmons.find('');
		assert(stabmons.results.some(row => row[0] === 'move' && row[1] === 'makeitrain'));
		assert(!stabmons.results.some(row => row[0] === 'move' && row[1] === 'bulletpunch'));
	});

	it('rebuilds native move pools when selecting and removing the reference pool controls', () => {
		const search = new DexSearch('move', 'gen9ou', 'mew');
		search.find('');
		const original = plain(search.results);
		search.find('natdex');
		search.selectResult();
		search.find('teleport');
		assert.equal(search.illegalLabel('teleport'), null);
		search.removeFilter();
		search.find('');
		assert.deepEqual(plain(search.results), original);
		search.find('hackmons');
		search.selectResult();
		search.find('fissure');
		assert.equal(search.illegalLabel('fissure'), null);
		assert(!search.results.some(row => row[0] === 'header' && row[1] === 'Banned Moves'));
		search.find('new');
		assert(search.results.some(row => row[0] === 'moveflag' && row[1] === 'new'));
		search.selectResult();
		search.find('');
		assert(search.results.some(row => row[0] === 'move' && row[1] === 'fissure'));
		search.removeFilter();
		search.removeFilter();
		search.find('custom game');
		search.selectResult();
		search.find('');
		assert(search.results.some(row => row[0] === 'move' && row[1] === 'maxflare'));
		assert.equal(search.addFilter(['!moveflag', 'hackmons']), false);
		search.removeFilter();
		search.find('');
		assert.deepEqual(plain(search.results), original);
	});

	it('matches coverage queries against defending typings, including special effectiveness', () => {
		const search = new DexSearch('move', 'gen9ou', 'mew');
		search.find('cov water flying');
		assert(search.results.some(row => row[0] === 'movecoverage' && row[1] === 'Water/Flying'));
		search.selectResult();
		assert.deepEqual(plain(search.filters), [['movecoverage', 'Water/Flying']]);
		assert(search.typedSearch.filter(['move', 'thunderbolt'], search.filters));
		assert(search.typedSearch.filter(['move', 'freezedry'], search.filters));
		assert(!search.typedSearch.filter(['move', 'icebeam'], search.filters));
		assert(!search.typedSearch.filter(['move', 'seismictoss'], [['movecoverage', 'Dark']]));
		assert(search.typedSearch.filter(['move', 'thousandarrows'], [['movecoverage', 'Electric/Flying']]));
		assert(!search.typedSearch.filter(['move', 'earthquake'], [['movecoverage', 'Electric/Flying']]));
		assert(search.typedSearch.filter(['move', 'flyingpress'], [['movecoverage', 'Dark/Fighting']]));
		search.removeFilter();
		search.find('coverage fire');
		assert.equal(search.results.filter(row => row[0] === 'movecoverage').length, 1);
		search.find('coverage fire ');
		assert(search.results.filter(row => row[0] === 'movecoverage').length > 1);
		search.find('!cov water, flying');
		search.selectResult();
		assert.deepEqual(plain(search.filters), [['!movecoverage', 'Water/Flying']]);
	});

	it('renders native filter rows, aliases, partial highlights and negated chips in both clients', () => {
		const search = new DexSearch('move', 'gen9ou', 'charizard');
		const legacy = Object.create(context.BattleSearch.prototype);
		legacy.engine = search;
		const modern = Object.create(context.PSSearchResults.prototype);
		modern.props = {search};
		for (const [query, id, expected] of [
			['con', 'contact', '<b>Con</b>tact'], ['!con', 'contact', '!<b>Con</b>tact'],
			['healing', 'recovery', '<b>Recovery</b>'], ['!biting', 'bite', '!<b>Bite</b>'],
		]) {
			search.find(query);
			for (const html of [legacy.renderRow(id, 'moveflag', 0, 0), modern.renderRowHTML(['moveflag', id], 0)]) {
				assert(html.includes(`class="col namecol">${expected}</span>`), query);
				assert(html.includes(`data-entry="moveflag|${id}"`));
				assert(html.includes('<em>Filter</em>'));
			}
		}
		search.find('!');
		assert.equal(search.results.filter(row => row[0] === 'moveflag').length, 34);
		const pokemon = new DexSearch('pokemon', 'gen9ou');
		pokemon.find('triage');
		assert(!pokemon.results.some(row => row[0] === 'moveflag'));
	});
});

describe('OR filters', () => {
	it('combines branches while preserving native AND filters and extends the previous chip', () => {
		const search = new DexSearch('move', 'gen9ou', 'mew');
		search.find('fire | ice');
		assert.equal(search.exactMatch, true);
		search.selectResult();
		assert.equal(search.filters[0][0], 'or');
		assert.equal(search.getFilterName(...search.filters[0]), '(Fire | Ice)');
		search.addFilter(['category', 'Physical']);
		assert(search.typedSearch.filter(['move', 'firepunch'], search.filters));
		assert(!search.typedSearch.filter(['move', 'icebeam'], search.filters));
		assert(!search.typedSearch.filter(['move', 'thunderpunch'], search.filters));
		search.removeFilter();
		search.find('| electric');
		search.selectResult();
		assert.equal(search.filters.length, 1);
		assert.equal(search.getFilterName(...search.filters[0]), '(Fire | Ice | Electric)');
	});

	it('supports properties, matchup aliases and negation without accepting pool controls', () => {
		const moves = new DexSearch('move', 'gen9ou', 'mew');
		moves.find('recovery | pivot');
		moves.selectResult();
		assert(moves.typedSearch.filter(['move', 'recover'], moves.filters));
		assert(moves.typedSearch.filter(['move', 'uturn'], moves.filters));
		assert(!moves.typedSearch.filter(['move', 'tackle'], moves.filters));
		for (const query of ['hackmons | contact', 'new | contact', 'fire | nonsense', 'fire | fire']) {
			moves.find(query);
			assert(!moves.results.some(row => row[0] === 'or'), query);
		}
		assert.equal(moves.addFilter(['or', encodeURIComponent(JSON.stringify([['or', 'x'], ['type', 'Fire']]))]), false);
		const pokemon = new DexSearch('pokemon', 'gen9ou');
		pokemon.find('fire weak | !water resist');
		pokemon.selectResult();
		assert.equal(pokemon.filters[0][0], 'or');
		assert.equal(pokemon.getFilterName(...pokemon.filters[0]), '(Weak Fire | !Resists Water)');
	});

	it('keeps Bypasses Substitute and displays coverage type icons in both clients', () => {
		const search = new DexSearch('move', 'gen9ou', 'mew');
		search.find('bypasses substitute');
		assert(search.results.some(row => row[0] === 'moveflag' && row[1] === 'bypass'));
		for (const id of ['curestatus', 'thaws', 'bypassprotect', 'redirection', 'assist']) assert.equal(search.addFilter(['moveflag', id]), false);
		search.find('coverage water/flying');
		const legacy = Object.create(context.BattleSearch.prototype);
		legacy.engine = search;
		const modern = Object.create(context.PSSearchResults.prototype);
		modern.props = {search};
		for (const html of [legacy.renderRow('Water/Flying', 'movecoverage', 0, 0), modern.renderRowHTML(['movecoverage', 'Water/Flying'], 0)]) {
			assert(html.includes('alt="Water"'));
			assert(html.includes('alt="Flying"'));
		}
	});
});
