const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {context: c} = createClientContext(['battle-dex-search', 'battle-searchresults']);
for (const [file, key] of [['pokedex', 'BattlePokedex'], ['aliases', 'BattleAliases'], ['moves', 'BattleMovedex'],
	['items', 'BattleItems'], ['abilities', 'BattleAbilities'], ['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable']]) {
	c[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
Object.assign(c, require('../../play.pokemonshowdown.com/data/search-index'));
c.BattleLog = {escapeHTML: value => String(value)};
c.jQuery = {};
vm.runInContext(fs.readFileSync('play.pokemonshowdown.com/src/oldclient/search.js', 'utf8'), c);
const {DexSearch} = c;
const {Dex: ServerDex} = require('../../caches/pokemon-showdown/dist/sim/dex');
const plain = value => JSON.parse(JSON.stringify(value));
const ids = ['mega', 'fe', 'recovery', 'pivot', 'phaze', 'priority', 'removal', 'legendary', 'boxlegend',
	'mythical', 'hazards', 'selfko', 'restricted', 'banned'];

function renders(search, row) {
	const old = Object.create(c.BattleSearch.prototype);
	old.engine = search;
	const modern = Object.create(c.PSSearchResults.prototype);
	modern.props = {search};
	return [old.renderRow(row[1], row[0], row[2] || 0, row[3] || 0), modern.renderRowHTML(row, 0)];
}

describe('Native Pokémon property filters', () => {
	it('does not highlight the whole display name for an alias prefix', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('f');
		assert(search.results.some(row => row[0] === 'pokefilter' && row[1] === 'phaze'));
		assert.equal(search.getFormatFilterMatchEnd('pokefilter', 'phaze'), 0);
		assert.equal(search.getFormatFilterMatchEnd('pokefilter', 'fe'), 1);
	});
	it('groups format-banned Pokémon in blank, searched, filtered and sorted lists without hiding Illegal tags', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		for (const query of ['', 'mewtwo']) {
			search.find(query);
			const header = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Banned Pokémon');
			const index = search.results.findIndex(row => row[0] === 'pokemon' && row[1] === 'mewtwo');
			assert(header >= 0 && index > header, query);
			assert.equal(search.getDisplayIllegalLabel('mewtwo'), 'Illegal');
			const end = search.results.findIndex((row, i) => i > header && row[0] === 'header');
			const names = search.results.slice(header + 1, end < 0 ? undefined : end).map(row => row[1]);
			assert.deepEqual(plain(names), [...names].sort());
		}
		search.find('ferrothorn');
		assert(!search.results.some(row => row[0] === 'header' && row[1] === 'Banned Pokémon'));
		search.addFilter(['type', 'Psychic']);
		search.sortCol = 'bst';
		search.find('');
		assert(search.results.some(row => row[0] === 'header' && row[1] === 'Banned Pokémon'));
		assert(!search.results.some(row => row[0] === 'pokemon' && row[1] === 'groudon'));
		const mnm = new DexSearch('pokemon', 'gen9mixandmega');
		mnm.addFilter(['stone', 'salamencite']);
		mnm.find('slaking');
		assert(!mnm.results.some(row => row[0] === 'header' && row[1] === 'Banned Pokémon'));
		assert.equal(mnm.getDisplayIllegalLabel('slaking'), 'Illegal');
	});
	it('recognizes VGC restricted legends even in regulations which ban them', () => {
		for (const format of ['gen9vgc2025regi', 'gen9vgc2023regd', 'gen8vgc2022', 'gen9championsvgc2026regmd']) {
			const search = new DexSearch('pokemon', format);
			for (const id of ['kyogre', 'groudon', 'mewtwo']) {
				assert(search.typedSearch.filter(['pokemon', id], [['pokefilter', 'restricted']]), `${format}/${id}`);
			}
			for (const id of ['incineroar', 'urshifu', 'mew']) {
				assert(!search.typedSearch.filter(['pokemon', id], [['pokefilter', 'restricted']]), `${format}/${id}`);
			}
		}
	});
	it('offers Real Bulk as a non-negatable sorting control in both clients', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		for (const query of ['real bulk', 'bulk', 'totalbulk']) {
			search.find(query);
			const row = search.results.find(row => row[0] === 'pokefilter' && row[1] === 'realbulk');
			assert(row, query);
			for (const html of renders(search, row)) {
				assert(html.includes('data-entry="pokefilter|realbulk"'));
				assert(html.includes('Real Bulk'));
			}
		}
		assert(!search.addFilter(['!pokefilter', 'realbulk']));
		search.find('recovery | bulk');
		assert(!search.results.some(row => row[0] === 'or' && search.getOrSuggestion(row[1])?.[1] === 'realbulk'));
		assert(search.addFilter(['pokefilter', 'realbulk']));
		assert.equal(search.getFilterName(...search.filters[0]), 'Real Bulk');
		search.find('');
		assert(search.results.some(row => row[0] === 'pokemon' && row[1] === 'garchomp'));
	});

	it('sorts Real Bulk using the reference investment, modified bases, and combined defenses', () => {
		const bulk = (stats, stat, combined) => {
			const hp = stats.hp === 1 ? 1 : 2 * stats.hp + 204;
			return hp * (combined ? Math.floor((2 * Math.max(stats.def, stats.spd) + 99) * 1.1) +
				2 * Math.min(stats.def, stats.spd) + 36 : Math.floor((2 * stats[stat] + 99) * 1.1));
		};
		for (const format of ['gen9ou', 'gen9mixandmega', 'gen9badnboosted', 'gen9noholdsbarred']) {
			const search = new DexSearch('pokemon', format);
			const filters = [['pokefilter', 'realbulk']];
			if (format === 'gen9mixandmega') filters.push(['stone', 'salamencite']);
			search.typedSearch.getResults(filters);
			const rows = ['blissey', 'shuckle', 'corviknight', 'garchomp', 'shedinja'].map(id => ['pokemon', id]);
			for (const stat of ['def', 'spd']) {
				const expected = [...rows].sort((a, b) => bulk(search.typedSearch.getBaseStats(c.Dex.species.get(b[1])),
					stat, format === 'gen9noholdsbarred') - bulk(search.typedSearch.getBaseStats(c.Dex.species.get(a[1])),
					stat, format === 'gen9noholdsbarred'));
				assert.deepEqual(plain(search.typedSearch.sort([...rows], stat)), expected, `${format}/${stat}`);
				assert.deepEqual(plain(search.typedSearch.sort([...rows], stat, true)), expected.reverse());
			}
			search.typedSearch.getResults(null);
			const normal = [...rows].sort((a, b) => {
				const score = id => {
					const stats = search.typedSearch.getBaseStats(c.Dex.species.get(id));
					return stats.def + (format === 'gen9noholdsbarred' ? stats.spd : 0);
				};
				return score(b[1]) - score(a[1]);
			});
			assert.deepEqual(plain(search.typedSearch.sort([...rows], 'def')), normal);
		}
	});

	it('uses a Filters header and native highlighting, labels and chips for every property', () => {
		for (const negated of ['', '!']) for (const id of ids) {
			const search = new DexSearch('pokemon', 'gen9ou');
			search.find(negated + search.getPokemonFilterName(id));
			const row = search.results.find(row => row[0] === 'pokefilter' && row[1] === id);
			assert(row, negated + id);
			assert.equal(search.results[0][1], 'Filters');
			assert.equal(search.exactMatch, true, id);
			for (const html of renders(search, row)) {
				assert(html.includes('data-entry="pokefilter|' + id + '"'));
				assert(html.includes('<b>'), negated + id);
				assert(html.includes('<em>Filter</em>'));
				assert(!html.includes('not found'));
				if (negated) assert(html.includes('!'));
			}
			search.selectResult(search.results.indexOf(row));
			assert.deepEqual(plain(search.filters), [[negated + 'pokefilter', id]]);
			assert.equal(search.getFilterName(...search.filters[0]), negated + search.getPokemonFilterName(id));
			search.removeFilter();
			assert.equal(search.filters, null);
		}
	});

	it('matches the category filters, including alternate formes and fully evolved species', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		c.Dex.species.get('missingproperty');
		assert(!search.typedSearch.filter(['pokemon', 'missingproperty'], [['!pokefilter', 'mega']]));
		for (const [id, yes, no] of [['mega', 'charizardmegax', 'charizard'], ['fe', 'venusaur', 'bulbasaur'],
			['legendary', 'zapdosgalar', 'mewtwo'], ['boxlegend', 'mewtwomegay', 'zapdos'],
			['mythical', 'deoxysattack', 'pikachu']]) {
			for (const [species, expected] of [[yes, true], [no, false]]) {
				assert.equal(search.typedSearch.filter(['pokemon', species], [['pokefilter', id]]), expected, `${id}/${species}`);
				assert.equal(search.typedSearch.filter(['pokemon', species], [['!pokefilter', id]]), !expected);
			}
		}
	});

	it('matches the server tags for every species, including inherited forme tags', () => {
		const groups = {legendary: 'Sub-Legendary', boxlegend: 'Restricted Legendary', mythical: 'Mythical'};
		for (const format of ['gen1ou', 'gen6ou', 'gen9ou', 'gen9championsou', 'gen9nationaldex']) {
			const search = new DexSearch('pokemon', format);
			const server = ServerDex.mod(ServerDex.formats.get(format).mod);
			for (const species of server.species.all()) {
				if (!search.dex.species.get(species.id).exists) continue;
				for (const [id, tag] of Object.entries(groups)) {
					const expected = species.tags.includes(tag);
					assert.equal(search.typedSearch.filter(['pokemon', species.id], [['pokefilter', id]]),
						expected, `${format}/${id}/${species.id}`);
					assert.equal(search.typedSearch.filter(['pokemon', species.id], [['!pokefilter', id]]),
						!expected, `${format}/!${id}/${species.id}`);
				}
			}
		}
	});

	it('uses server classifications for Ogerpon, Terapagos, Ultra Beasts and alternate formes', () => {
		const search = new DexSearch('pokemon', 'gen9nationaldex');
		for (const [id, species, expected] of [
			['legendary', 'ogerponhearthflame', true], ['mythical', 'ogerpon', false],
			['legendary', 'okidogi', true], ['mythical', 'okidogi', false],
			['boxlegend', 'terapagosstellar', true], ['boxlegend', 'cosmoem', true],
			['legendary', 'nihilego', false], ['mythical', 'deoxysattack', true],
			['boxlegend', 'mewtwomegay', true], ['legendary', 'zapdosgalar', true],
		]) {
			assert.equal(search.typedSearch.filter(['pokemon', species], [['pokefilter', id]]), expected, `${id}/${species}`);
		}
	});

	it('matches move access rather than abilities or status-move priority', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		for (const [id, yes, no] of [['recovery', 'blissey', 'garchomp'], ['priority', 'dragonite', 'bulbasaur'],
			['pivot', 'corviknight', 'magikarp'], ['removal', 'torkoal', 'magikarp'],
			['hazards', 'gliscor', 'magikarp'], ['phaze', 'dragonite', 'magikarp'], ['selfko', 'golem', 'magikarp']]) {
			assert(search.typedSearch.filter(['pokemon', yes], [['pokefilter', id]]), id + '/' + yes);
			assert(!search.typedSearch.filter(['pokemon', no], [['pokefilter', id]]), id + '/' + no);
		}
	});

	it('uses donated and format-granted movepools, and invalidates the utility cache', () => {
		const ou = new DexSearch('pokemon', 'gen9ou');
		const stab = new DexSearch('pokemon', 'gen9stabmons');
		assert(!ou.typedSearch.filter(['pokemon', 'garchomp'], [['pokefilter', 'recovery']]));
		assert(stab.typedSearch.filter(['pokemon', 'garchomp'], [['pokefilter', 'recovery']]));
		const set = {species: 'Magikarp', name: 'Gyarados', moves: []};
		const ce = new DexSearch('pokemon', 'gen9crossevolution', set);
		assert(ce.typedSearch.filter(['pokemon', 'magikarp'], [['into', 'milotic'], ['pokefilter', 'recovery']]));
		assert(!ce.typedSearch.filter(['pokemon', 'magikarp'], [['into', 'gyarados'], ['pokefilter', 'recovery']]));
		const inheritance = new DexSearch('pokemon', 'gen9inheritance', {species: 'Corviknight', name: 'Garganacl', moves: []});
		inheritance.filters = [['pokefilter', 'recovery']];
		inheritance.find('');
		assert(inheritance.results.some(row => row[0] === 'pokemon' && row[1] === 'corviknight'));
		inheritance.typedSearch.set.name = 'Tauros';
		inheritance.find('');
		assert(!inheritance.results.some(row => row[0] === 'pokemon' && row[1] === 'corviknight'));
	});

	it('distinguishes format bans, restrictions and unavailable Pokémon', () => {
		const ou = new DexSearch('pokemon', 'gen9ou');
		assert(ou.typedSearch.filter(['pokemon', 'mewtwo'], [['pokefilter', 'banned']]));
		assert(!ou.typedSearch.filter(['pokemon', 'corviknight'], [['pokefilter', 'banned']]));
		assert(!ou.typedSearch.filter(['pokemon', 'ferrothorn'], [['pokefilter', 'banned']]));
		const mnm = new DexSearch('pokemon', 'gen9mixandmega');
		assert(mnm.typedSearch.filter(['pokemon', 'slaking'], [['pokefilter', 'restricted']]));
		assert(!mnm.typedSearch.filter(['pokemon', 'corviknight'], [['pokefilter', 'restricted']]));
	});

	it('supports OR autocomplete and negated last branches', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('recovery | pri');
		const row = search.results.find(row => row[0] === 'or' && search.getOrSuggestion(row[1])?.[1] === 'priority');
		assert(row);
		search.selectResult(search.results.indexOf(row));
		assert.equal(search.getFilterName(...search.filters[0]), '(Recovery | Priority)');
		search.find('| !haz');
		const hazard = search.results.find(row => row[0] === 'or' && search.getOrSuggestion(row[1])?.[1] === 'hazards');
		assert(hazard);
		search.selectResult(search.results.indexOf(hazard));
		assert.equal(search.getFilterName(...search.filters[0]), '(Recovery | Priority | !Hazards)');
		search.find('');
		const branches = JSON.parse(decodeURIComponent(search.filters[0][1]));
		for (const species of ['blissey', 'dragonite', 'garchomp', 'corviknight', 'bulbasaur']) {
			const pokemon = ['pokemon', species];
			assert.equal(search.typedSearch.filter(pokemon, search.filters), branches.some(branch => search.typedSearch.filter(pokemon, [branch])));
		}
	});

	it('shows Cross Evolution stage filters only in their format, and keeps property namespaces separate', () => {
		const ce = new DexSearch('pokemon', 'gen9crossevolution');
		for (const [id, species] of [['stage1', 'pichu'], ['stage2', 'pikachu'], ['stage3', 'raichu']]) {
			ce.find(ce.getPokemonFilterName(id));
			assert(ce.results.some(row => row[0] === 'pokefilter' && row[1] === id));
			assert(ce.typedSearch.filter(['pokemon', species], [['pokefilter', id]]));
		}
		const search = new DexSearch('pokemon', 'gen9ou');
		for (const query of ['eeveelution', 'paradox', 'neutral', 'hackmons']) {
			search.find(query);
			assert(!search.results.some(row => row[0] === 'pokefilter'), query);
			assert.equal(search.addFilter(['pokefilter', query]), false);
		}
		search.find('stage');
		assert(!search.results.some(row => row[0] === 'pokefilter'));
		search.find('!');
		assert.equal(search.results.filter(row => row[0] === 'pokefilter').length, ids.length);
		const moves = new DexSearch('move', 'gen9ou', 'Mew');
		moves.find('recovery');
		assert(moves.results.some(row => row[0] === 'moveflag' && row[1] === 'recovery'));
		assert(!moves.results.some(row => row[0] === 'pokefilter'));
	});
});
