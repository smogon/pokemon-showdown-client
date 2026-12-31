const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {Dex: ServerDex} = require('../../caches/pokemon-showdown/dist/sim/dex');

const {context} = createClientContext(['battle-dex-search', 'battle-searchresults']);
for (const [file, key] of [
	['pokedex', 'BattlePokedex'], ['items', 'BattleItems'], ['aliases', 'BattleAliases'], ['moves', 'BattleMovedex'], ['abilities', 'BattleAbilities'],
	['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable'],
]) {
	context[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
Object.assign(context, require('../../play.pokemonshowdown.com/data/search-index'));
context.BattleText = {en: require('../../play.pokemonshowdown.com/data/text/en').BattleText};
context.BattleLog = {escapeHTML: text => String(text)};
context.jQuery = {};
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../play.pokemonshowdown.com/src/oldclient/search.js'), 'utf8'), context);
const {DexSearch, Dex} = context;
const plain = value => JSON.parse(JSON.stringify(value));

describe('Teambuilder filters', () => {
	it('keeps ordinary type searches separate from explicit matchup searches', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('fire');
		for (const mode of ['weak', 'resists']) {
			assert(!search.results.some(row => row[0] === mode));
		}
		search.find('wea');
		assert(search.results.some(row => row[0] === 'ability' && row[1] === 'weakarmor'));
		assert.equal(search.results.filter(row => row[0] === 'weak').length, 0);
		search.find('weak fire');
		assert.deepEqual(plain(search.results), [['header', 'Types'], ['weak', 'fire']]);
		search.find('resists');
		assert.equal(search.results.filter(row => row[0] === 'resists').length, 18);
	});

	it('offers the displayed Weak wording and puts its Types section first', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		for (const negated of ['', '!']) {
			for (const query of ['weak', 'weak ', 'weak t', 'weak to', 'weak to ', 'resists', 'resists ']) {
				search.find(negated + query);
				assert.deepEqual(plain(search.results[0]), ['header', 'Types'], negated + query);
				const mode = query.startsWith('res') ? 'resists' : 'weak';
				assert.equal(search.results.filter(row => row[0] === mode).length, 18, negated + query);
				assert.equal(search.results[1][0], mode, negated + query);
			}
			for (const query of ['weak fi', 'weak to fi', 'resists fi']) {
				search.find(negated + query);
				const mode = query.startsWith('res') ? 'resists' : 'weak';
				assert.deepEqual(plain(search.results), [['header', 'Types'], [mode, 'fighting'], [mode, 'fire']], negated + query);
			}
		}
	});

	it('counts filter matches before considering fuzzy matches and reports complete labels as exact', () => {
		const search = new DexSearch('pokemon', 'gen9mixandmega');
		for (const query of ['weak', 'weak to', 'resists', '!resists', 'stone', 'stone aggronite']) {
			search.find(query);
			assert(!search.results.some(row => row[0] === 'html'), query);
			assert(!search.results.some(row => ['reshiram', 'rest'].includes(row[1])), query);
		}
		for (const query of ['weak fire', 'weak to fire', '!resists fire', 'aggronite', 'stone aggronite']) {
			search.find(query);
			assert.equal(search.exactMatch, true, query);
		}
		search.find('wea');
		assert(search.results.some(row => row[0] === 'ability' && row[1] === 'weakarmor'));
		search.find('charizrd');
		assert(search.results.some(row => row[0] === 'html' && row[1].includes('No exact match found')));
		const ordinary = new DexSearch('item', 'gen9ou');
		ordinary.find('resists');
		assert(ordinary.results.some(row => row[0] === 'html'));
	});

	it('shares aliases between matching, highlighting, exact matches and selected chips', () => {
		const search = new DexSearch('pokemon', 'gen9mixandmega');
		for (const alias of ['weakness', 'weaknesses', 'weak to']) {
			for (const negated of ['', '!']) {
				search.find(negated + alias + ' fire');
				assert.deepEqual(plain(search.results), [['header', 'Types'], ['weak', 'fire']]);
				assert.equal(search.exactMatch, true);
				assert.equal(search.getMatchupHighlight('fire'), 4);
				assert.equal(search.getMatchupPrefixHighlight('weak'), 4);
			}
		}
		for (const alias of ['resist', 'resistance', 'resistances', 'resistant', 'resistant to']) {
			for (const negated of ['', '!']) {
				search.find(negated + alias + ' fire');
				assert.deepEqual(plain(search.results), [['header', 'Types'], ['resists', 'fire']]);
				assert.equal(search.exactMatch, true);
				assert.equal(search.getMatchupHighlight('fire'), 4);
			}
		}
		for (const alias of ['mnm', 'm&m', 'mix and mega', 'mix n mega', 'mega', 'mega stone', 'mega stones', 'stone', 'stones']) {
			search.find(alias + ' fire mem');
			assert.equal(search.results[0][1], 'Mix and Mega Filters');
			assert(search.results.some(row => row[0] === 'stone' && row[1] === 'firememory'));
			assert.equal(search.getStoneMatchEnd('firememory'), 8);
			search.find(alias + ' aggronite');
			assert.equal(search.exactMatch, true, alias);
			assert(!search.results.some(row => row[0] === 'html'), alias);
		}
		search.selectResult();
		assert.deepEqual(plain(search.filters), [['stone', 'aggronite']]);
		search.removeFilter();
		for (const [alias, item] of [['salamence', 'salamencite'], ['mence', 'salamencite'], ['sableye', 'sablenite']]) {
			search.find('mnm ' + alias);
			assert(search.results.some(row => row[0] === 'stone' && row[1] === item), alias);
			assert.equal(search.getStoneMatchEnd(item), search.dex.items.get(item).name.length, alias);
			assert(!search.results.some(row => row[0] === 'html'), alias);
		}

		assert.equal(search.getFilterName('stone', 'aggronite'), 'Aggronite');
	});

	it('accepts type-first matchup aliases with the same highlighting and selected chips', () => {
		for (const type of Dex.types.names()) {
			for (const [suffix, mode] of [['weak', 'weak'], ['weakness', 'weak'], ['resist', 'resists'], ['resistance', 'resists']]) {
				for (const negated of ['', '!']) {
					const search = new DexSearch('pokemon', 'gen9ou');
					search.find(negated + type + ' ' + suffix);
					assert.deepEqual(plain(search.results), [['header', 'Types'], [mode, type.toLowerCase()]]);
					assert.equal(search.exactMatch, true);
					assert.equal(search.getMatchupHighlight(type.toLowerCase()), type.length);
					search.selectResult();
					assert.deepEqual(plain(search.filters), [[negated + mode, type]]);
				}
			}
		}
	});

	it('puts explicitly requested matchup options in Types, while plain types stay uncluttered', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		for (const query of ['fire', '!fire']) {
			search.find(query);
			assert(search.results.some(row => row[0] === 'type' && row[1] === 'fire'));
			assert(!search.results.some(row => row[0] === 'weak' || row[0] === 'resists'));
		}
		for (const query of ['weak fire', '!weak fire', 'resists fire', '!resists fire']) {
			search.find(query);
			assert.equal(search.results[0][1], 'Types');
			assert(!search.results.some(row => row[0] === 'header' && ['Weaknesses', 'Resistances'].includes(row[1])));
		}
	});

	it('keeps the native illegal Pokémon section after ordinary type results', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('');
		search.find('fire');
		const illegal = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Illegal Pokémon');
		const types = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Types');
		assert(types >= 0 && illegal > types);
		assert(!search.results.some(row => ['weak', 'resists'].includes(row[0])));
	});

	it('preserves normal groups and prefixes every negated suggestion', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('!fire');
		assert(search.results.some(row => row[0] === 'header' && row[1] === 'Types'));
		assert(!search.results.some(row => row[0] === 'pokemon' || row[0] === 'html'));
		assert(!search.results.some(row => row[0] === 'header' && row[1].startsWith('Not')));
		assert.equal(search.getResultName(['weak', 'fire']), '!Weak Fire');
		assert.equal(search.getResultName(['resists', 'fire']), '!Resists Fire');
		assert.equal(search.getResultName(['ability', 'flashfire']), '!Flash Fire');
		assert.equal(search.getResultName(['move', 'fireblast']), '!Fire Blast');
		search.find('fire');
		assert.equal(search.getResultName(['weak', 'fire']), 'Weak Fire');
	});

	it('keeps polarity in the query cache and in each selected chip', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('weak fire');
		search.selectResult(search.results.findIndex(row => row[0] === 'weak'));
		search.find('!weak fire');
		search.selectResult(search.results.findIndex(row => row[0] === 'weak'));
		search.find('!resists fire');
		search.selectResult();
		assert.deepEqual(plain(search.filters), [['weak', 'Fire'], ['!weak', 'Fire'], ['!resists', 'Fire']]);
		assert(search.removeFilter(['!weak', 'Fire']));
		assert.deepEqual(plain(search.filters), [['weak', 'Fire'], ['!resists', 'Fire']]);
		assert(search.removeFilter());
		assert.deepEqual(plain(search.filters), [['weak', 'Fire']]);
		search.find('!');
		assert.equal(search.results.filter(row => row[0] === 'type').length, 18);
		search.find('');
		assert.equal(search.negatedQuery, false);
		assert(!search.results.some(row => row[0] === 'weak'));
	});

	it('matches the server type chart across generations and Champions', () => {
		for (const mod of ['gen1', 'gen2', 'gen5', 'gen6', 'gen9', 'champions']) {
			const format = mod === 'champions' ? 'gen9championsou' : `${mod}ou`;
			const search = new DexSearch('pokemon', format);
			const server = ServerDex.mod(mod);
			for (const id of Object.keys(context.BattlePokedex)) {
				const species = search.dex.species.get(id);
				if (!species.exists || species.gen > search.dex.gen || !server.species.get(id).exists) continue;
				for (const type of search.dex.types.names()) {
					const expected = server.getImmunity(type, species.types) ? 2 ** server.getEffectiveness(type, species.types) : 0;
					for (const mode of ['weak', 'resists']) {
						const matches = mode === 'weak' ? expected > 1 : expected < 1;
						assert.equal(search.typedSearch.filter(['pokemon', id], [[mode, type]]), matches, `${mod} ${id} ${mode} ${type}`);
						assert.equal(search.typedSearch.filter(['pokemon', id], [[`!${mode}`, type]]), !matches);
					}
				}
			}
		}
	});

	it('negates existing Pokémon and move filters without changing their meaning', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		const row = ['pokemon', 'charizard'];
		for (const filter of [['type', 'Fire'], ['ability', 'Blaze'], ['tier', 'OU'], ['egggroup', 'Dragon'], ['move', 'roost']]) {
			assert.equal(search.typedSearch.filter(row, [[`!${filter[0]}`, filter[1]]]), !search.typedSearch.filter(row, [filter]));
		}
		const moves = new DexSearch('move', 'gen9ou', 'charizard');
		moves.find('!fire');
		assert(moves.results.some(result => result[0] === 'type' && result[1] === 'fire'));
		assert(!moves.results.some(result => result[0] === 'move' || result[0] === 'pokemon'));
		moves.selectResult();
		assert.deepEqual(plain(moves.filters), [['!type', 'Fire']]);
		assert(!moves.typedSearch.filter(['move', 'flamethrower'], moves.filters));
		assert(moves.typedSearch.filter(['move', 'airslash'], moves.filters));
		moves.find('!');
		assert.equal(moves.results.filter(result => result[0] === 'category').length, 3);
	});

	it('separates learned banned moves across searches, filters and sorting', () => {
		for (const format of ['gen9ou', 'gen9championsalmostanyability']) {
			const search = new DexSearch('move', format, 'gengar');
			for (const query of ['hypnosis', '']) {
				search.find(query);
				const banned = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Banned Moves');
				const spore = search.results.findIndex(row => row[0] === 'move' && row[1] === 'hypnosis');
				assert(banned >= 0 && spore > banned, `${format}: ${query}`);
				assert.equal(search.illegalLabel('hypnosis'), 'Banned');
				const legacy = Object.create(context.BattleSearch.prototype);
				legacy.engine = search;
				const modern = Object.create(context.PSSearchResults.prototype);
				modern.props = {search};
				modern.moveIds = [];
				modern.URL_ROOT = '//dex.pokemonshowdown.com/';
				for (const html of [
					legacy.renderRow('hypnosis', 'move', 0, 0, '<em>Banned</em>'),
					modern.renderRowHTML(['move', 'hypnosis'], 0),
				]) {
					assert(!html.includes('Banned'));
					assert(html.includes('Accuracy'));
				}

			}
			search.filters = [['type', 'Psychic']];
			search.toggleSort('priority');
			search.find('');
			assert(search.results.some(row => row[0] === 'header' && row[1] === 'Banned Moves'));
			const unlearnable = new DexSearch('move', format, 'dragonite');
			unlearnable.find('hypnosis');
			assert(!unlearnable.results.some(row => row[0] === 'header' && row[1] === 'Banned Moves'));
			assert.equal(unlearnable.illegalLabel('hypnosis'), 'Illegal');
		}
	});

	it('sorts move priority descending, ascending, then restores the default order', () => {
		for (const format of ['gen6ou', 'gen9ou', 'gen9championsalmostanyability']) {
			const search = new DexSearch('move', format, 'dragonite');
			const ids = ['tackle', 'trickroom', 'extremespeed', 'quickattack', 'protect', 'roar'];
			const rows = () => ids.map(id => ['move', id]);
			search.toggleSort('priority');
			assert.equal(search.sortCol, 'priority');
			assert.equal(search.reverseSort, false);
			const desc = search.typedSearch.sort(rows(), search.sortCol, search.reverseSort);
			assert.deepEqual(plain(desc.map(row => row[1])), ['protect', 'extremespeed', 'quickattack', 'tackle', 'roar', 'trickroom']);
			search.toggleSort('priority');
			assert.equal(search.reverseSort, true);
			const asc = search.typedSearch.sort(rows(), search.sortCol, search.reverseSort);
			assert.deepEqual(plain(asc.map(row => row[1])), ['trickroom', 'roar', 'tackle', 'quickattack', 'extremespeed', 'protect']);
			const legacy = Object.create(context.BattleSearch.prototype);
			legacy.engine = search;
			legacy.sortCol = 'priority';
			const modern = Object.create(context.PSSearchResults.prototype);
			modern.props = {search};
			for (const html of [legacy.renderMoveSortRow(), modern.renderMoveSortRowHTML(0)]) {
				assert(html.indexOf('data-sort="priority"') > html.indexOf('data-sort="pp"'));
				assert(html.includes('prioritysortcol cur'));
			}
			search.toggleSort('priority');
			assert.equal(search.sortCol, null);
		}
	});

	it('highlights MnM item names in both item and filter rows', () => {
		const search = new DexSearch('pokemon', 'gen9mixandmega');
		const legacy = Object.create(context.BattleSearch.prototype);
		legacy.engine = search;
		const modern = Object.create(context.PSSearchResults.prototype);
		modern.props = {search};
		for (const [query, id, highlighted] of [
			['altaria', 'altarianite', 'Altaria'], ['stone fire mem', 'firememory', 'Fire Mem'],
			['stone Charizardite X', 'charizarditex', 'Charizardite X'],
		]) {
			search.find(query);
			for (const html of [legacy.renderRow(id, 'stone', 0, 0), modern.renderRowHTML(['stone', id], 0)]) {
				assert(html.includes(`<b>${highlighted}</b>`));
				assert(html.includes(`data-entry="stone|${search.dex.items.get(id).name}"`));
			}
		}
		search.setType('item', 'gen9mixandmega', {species: 'Dragonite', item: 'Leftovers', moves: []});
		search.find('altaria');
		const row = search.results.find(row => row[0] === 'item' && row[1] === 'altarianite');
		for (const html of [legacy.renderRow(row[1], 'item', row[2], row[3]), modern.renderRowHTML(row, 0)]) {
			assert(html.includes('<b>Altaria</b>nite'));
		}
	});

	it('highlights typed matchup words as well as type names in both clients', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		const legacy = Object.create(context.BattleSearch.prototype);
		legacy.engine = search;
		const modern = Object.create(context.PSSearchResults.prototype);
		modern.props = {search};
		for (const [query, type, expected] of [
			['wea', 'weak', '<b>Wea</b>k Fire'],
			['weak ', 'weak', '<b>Weak</b> Fire'],
			['weak to ', 'weak', '<b>Weak</b> Fire'],
			['weak fire', 'weak', '<b>Weak Fire</b>'],
			['weak to fire', 'weak', '<b>Weak Fire</b>'],
			['!weak to fire', 'weak', '!<b>Weak Fire</b>'],
			['weak to fi', 'weak', '<b>Weak Fi</b>re'],
			['res', 'resists', '<b>Res</b>ists Fire'],
			['resists ', 'resists', '<b>Resists</b> Fire'],
			['resists fire', 'resists', '<b>Resists Fire</b>'],
			['!weak ', 'weak', '!<b>Weak</b> Fire'],
			['!resists fi', 'resists', '!<b>Resists Fi</b>re'],
			['fire', 'weak', 'Weak <b>Fire</b>'],
		]) {
			search.find(query);
			for (const html of [legacy.renderRow('fire', type, 0, 0), modern.renderRowHTML([type, 'fire'], 0)]) {
				assert(html.includes(`class="col namecol">${expected}</span>`), query);
			}
		}
	});

	it('uses native rows and identical chip names in both builders', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('!fire');
		const legacy = Object.create(context.BattleSearch.prototype);
		legacy.engine = search;
		const modern = Object.create(context.PSSearchResults.prototype);
		modern.props = {search};
		modern.URL_ROOT = '//dex.pokemonshowdown.com/';
		for (const type of ['type', 'weak', 'resists']) {
			const name = type === 'type' ? '!Fire' : type === 'weak' ? '!Weak Fire' : '!Resists Fire';
			for (const html of [legacy.renderRow('fire', type, 0, 0), modern.renderRowHTML([type, 'fire'], 0)]) {
				assert(html.includes(`data-entry="${type}|Fire"`));
				assert(html.includes(`class="col namecol">${name.replace('Fire', type === 'type' ? 'Fire' : '<b>Fire</b>')}</span>`), html);
				assert(html.includes('sprites/types/Fire.png'));
			}
		}
		search.addFilter(['weak', 'fire']);
		legacy.filters = search.filters;
		assert(legacy.getFilterText().includes('!Weak Fire'));
		assert(context.PSSearchResults.renderFiltersHTML(search).includes('!Weak Fire'));
		assert.equal(Dex.species.get('Charizard').types.join('/'), 'Fire/Flying');
	});
});
