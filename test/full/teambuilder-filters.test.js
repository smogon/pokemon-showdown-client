const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {describe, it} = require('node:test');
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
const {DexSearch, Dex} = context;
const plain = value => JSON.parse(JSON.stringify(value));

describe('Teambuilder filters', () => {
	it('groups matchup suggestions alongside ordinary results', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		search.find('fire');
		for (const mode of ['weak', 'resists']) {
			assert(search.results.some(row => row[0] === mode && row[1] === 'fire'));
		}
		search.find('wea');
		assert(search.results.some(row => row[0] === 'ability' && row[1] === 'weakarmor'));
		assert.equal(search.results.filter(row => row[0] === 'weak').length, 18);
		search.find('weak fire');
		assert.deepEqual(plain(search.results), [['header', 'Weaknesses'], ['weak', 'fire']]);
		search.find('resists');
		assert.equal(search.results.filter(row => row[0] === 'resists').length, 18);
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
		search.find('fire');
		search.selectResult(search.results.findIndex(row => row[0] === 'weak'));
		search.find('!fire');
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
				assert(html.includes(`class="col namecol">${name}</span>`));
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
