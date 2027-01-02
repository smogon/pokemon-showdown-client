const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {context: c} = createClientContext(['battle-dex-search', 'battle-searchresults']);
for (const [file, key] of [['pokedex', 'BattlePokedex'], ['moves', 'BattleMovedex'], ['items', 'BattleItems'],
	['abilities', 'BattleAbilities'], ['aliases', 'BattleAliases'], ['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable']]) {
	c[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
Object.assign(c, require('../../play.pokemonshowdown.com/data/search-index'));
c.BattleText = {en: require('../../play.pokemonshowdown.com/data/text/en').BattleText};
c.BattleLog = {escapeHTML: s => String(s)};
c.jQuery = {};
vm.runInContext(fs.readFileSync('play.pokemonshowdown.com/src/oldclient/search.js', 'utf8'), c);
const {Dex, DexSearch} = c;
const plain = value => JSON.parse(JSON.stringify(value));
const renderers = search => {
	const old = Object.create(c.BattleSearch.prototype);
	old.engine = search;
	const modern = Object.create(c.PSSearchResults.prototype);
	modern.props = {search};
	modern.moveIds = [];
	modern.URL_ROOT = '//dex.pokemonshowdown.com/';
	return [row => old.renderRow(row[1], row[0], row[2] || 0, row[3] || 0,
		search.illegalLabel(row[1]) ? `<span class="col illegalcol"><em>${search.illegalLabel(row[1])}</em></span>` : ''),
	row => modern.renderRowHTML(row, 0)];
};

describe('Teambuilder format workflow', () => {
	it('groups all eligible gods first, then above Illegal when the team has a God', () => {
		const team = [{species: 'Corviknight', moves: []}];
		const search = new DexSearch('pokemon', 'gen9godlygift', team[0]);
		search.team = team;
		search.teamIndex = 0;
		search.find('');
		const index = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Gods');
		assert.equal(index, 1);
		const nextHeader = search.results.findIndex((row, i) => i > index && row[0] === 'header');
		const gods = search.results.slice(index + 1, nextHeader);
		assert(gods.length > 20);
		assert(gods.every(row => row[0] === 'pokemon' && search.isGodCandidate(row[1])));
		assert(gods.some(row => row[1] === 'groudon'));
		team.push({species: 'Groudon', moves: []});
		search.find('');
		const footer = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Gods');
		assert(footer > index);
		const after = search.results.slice(footer + 1).find(row => row[0] === 'header');
		assert(!after || ['Illegal results', 'Illegal Pokémon'].includes(after[1]));
		assert.equal(search.results.filter(row => row[0] === 'pokemon' && row[1] === 'groudon').length, 1);
	});

	it('shows legal Champions in-battle gods with full stats rather than illegal badges', () => {
		const search = new DexSearch('pokemon', 'gen9championsgodlygift');
		search.find('');
		assert(search.results.some(row => row[0] === 'header' && row[1] === 'Gods'));
		assert(search.results.some(row => row[0] === 'pokemon' && row[1] === 'garchompmega'));
		for (const render of renderers(search)) {
			const html = render(['pokemon', 'garchompmega']);
			assert(!html.includes('illegalcol'));
			assert(html.includes('statcol'));
		}
	});

	it('puts banned items under Banned Items and never renders Banned badges', () => {
		for (const [format, type, id] of [['gen9franticfusions', 'item', 'damprock'],
			['gen9championsalmostanyability', 'ability', 'hugepower']]) {
			const search = new DexSearch(type, format, {species: 'Corviknight', moves: []});
			search.find('');
			const header = search.results.findIndex(row => row[0] === 'header' && row[1] === `Banned ${type === 'item' ? 'Items' : 'Abilities'}`);
			const item = search.results.findIndex(row => row[0] === type && row[1] === id);
			assert(header >= 0 && item > header);
			assert.equal(search.illegalLabel(id), 'Banned');
			for (const render of renderers(search)) {
				const html = render([type, id]);
				assert(!html.includes('illegalcol'));
				assert(!html.includes('<em>Banned</em>'));
			}
		}
	});

	it('autocompletes the last OR branch with normal filter rows, highlighting and selection', () => {
		const search = new DexSearch('move', 'gen9ou', 'Mew');
		search.find('fire | ');
		assert(search.results.some(row => row[0] === 'or' && search.getOrSuggestion(row[1])?.[1] === 'ice'));
		search.find('fire | reco');
		const row = search.results.find(row => row[0] === 'or' && search.getOrSuggestion(row[1])?.[1] === 'recovery');
		assert(row);
		for (const render of renderers(search)) {
			const html = render(row);
			assert(html.includes('<b>Reco</b>very'));
			assert(html.includes('data-entry="or|'));
		}
		search.selectResult(search.results.indexOf(row));
		assert.equal(search.getFilterName(...search.filters[0]), '(Fire | Recovery)');
		search.find('| !wa');
		const water = search.results.find(row => row[0] === 'or' && search.getOrSuggestion(row[1])?.[1] === 'water');
		assert(water);
		search.selectResult(search.results.indexOf(water));
		assert.equal(search.filters.length, 1);
		assert.equal(search.getFilterName(...search.filters[0]), '(Fire | Recovery | !Water)');
	});

	it('keeps normal Pokémon filter autocomplete after |, including matchup aliases', () => {
		const search = new DexSearch('pokemon', 'gen9mixandmega');
		search.find('weak fire | levi');
		const row = search.results.find(row => row[0] === 'or' && search.getOrSuggestion(row[1])?.[0] === 'ability');
		assert(row);
		search.selectResult(search.results.indexOf(row));
		assert.equal(search.getFilterName(...search.filters[0]), '(Weak Fire | Levitate)');
	});


	it('groups banned moves for every National Dex Camove alias, including added moves', () => {
		for (const format of ['gen9natdexcamovechaos', 'gen9nationaldexcamovechaos', 'gen9natdexcamove', 'gen9nationaldexcamove']) {
			const search = new DexSearch('move', format, {species: 'Charizard', moves: []});
			for (const query of ['', 'extreme speed', 'spore']) {
				search.find(query);
				const header = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Banned Moves');
				assert(header >= 0, `${format}/${query}`);
				const id = query === 'spore' ? 'spore' : 'extremespeed';
				assert(search.results.findIndex(row => row[0] === 'move' && row[1] === id) > header);
				assert.equal(search.illegalLabel(id), 'Banned');
				for (const render of renderers(search)) {
					assert(!render(['move', id]).includes('<em>Banned</em>'));
				}
			}
			const items = new DexSearch('item', format, 'Charizard');
			items.find('damp rock');
			assert(items.results.some(row => row[0] === 'header' && row[1] === 'Banned Items'));
		}
	});

	it('matches Weak Fire | Resists Ice against the displayed candidate types, even in an empty Camomons slot', () => {
		for (const format of ['gen9ou', 'gen9camomons', 'gen9natdexcamovechaos']) {
			for (const moves of [[], ['Ice Beam', 'Pursuit']]) {
				const search = new DexSearch('pokemon', format, {species: '', moves});
				search.find('weak fire | resists ice');
				const index = search.results.findIndex(row => row[0] === 'or' &&
					search.getFilterName('or', row[1]) === '(Weak Fire | Resists Ice)');
				assert(index >= 0);
				search.selectResult(index);
				search.find('');
				assert(search.results.some(row => row[0] === 'pokemon' && row[1] === 'scizor'));
				assert(search.results.some(row => row[0] === 'pokemon' && row[1] === 'blastoise'));
				assert(!search.results.some(row => row[0] === 'pokemon' && row[1] === 'charizard'));
				const branches = JSON.parse(decodeURIComponent(search.filters[0][1]));
				for (const id of Object.keys(c.BattlePokedex)) {
					const row = ['pokemon', id];
					assert.equal(search.typedSearch.filter(row, search.filters),
						branches.some(branch => search.typedSearch.filter(row, [branch])), `${format}/${id}`);
				}
			}
		}
	});

	it('combines every ordinary National Dex move with Camomons typing for Camove Chaos', () => {
		for (const format of ['gen9nationaldexcamovechaos', 'gen9natdexcamove', 'gen9nationaldexcamove']) {
			const set = {species: 'Charizard', moves: ['Ice Beam', 'Pursuit']};
			const search = new DexSearch('move', format, set);
			search.find('');
			for (const id of Object.keys(c.BattleMovedex)) {
				const move = search.dex.moves.get(id);
				if (Dex.isTeambuilderMoveAvailable(move, format)) {
					assert.equal(search.illegalLabel(id), Dex.getTeambuilderBannedMoves(format).includes(id) ? 'Banned' : null, `${format}/${id}`);
				}
			}
			assert.equal(search.illegalLabel('pursuit'), null);
			assert.equal(search.illegalLabel('maxflare'), 'Illegal');
			assert.deepEqual(plain(Dex.getTeambuilderTypes(search.dex.species.get('Charizard'), format, set)), ['Ice', 'Dark']);
			set.moves[0] = 'Thunderbolt';
			assert.deepEqual(plain(Dex.getTeambuilderTypes(search.dex.species.get('Charizard'), format, set)), ['Electric', 'Dark']);
		}
	});
});
