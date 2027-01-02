const assert = require('node:assert/strict');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {Dex: ServerDex} = require('../../caches/pokemon-showdown/dist/sim/dex');
const {context} = createClientContext(['battle-dex-search']);
for (const [file, key] of [
	['pokedex', 'BattlePokedex'], ['aliases', 'BattleAliases'], ['moves', 'BattleMovedex'],
	['abilities', 'BattleAbilities'], ['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable'],
]) context[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
Object.assign(context, require('../../play.pokemonshowdown.com/data/search-index'));
const {Dex, DexSearch, BattleNatures} = context;
const plain = value => JSON.parse(JSON.stringify(value));

describe('Cross Evolution teambuilder previews', () => {
	it('matches the simulator for compatible evolution stages and preserves shared species data', () => {
		const format = ServerDex.formats.get('gen9crossevolution');
		for (const [base, donor] of [['Pichu', 'Gyarados'], ['Pikachu', 'Dragonite'], ['Chansey', 'Dragonite'], ['Magikarp', 'Milotic']]) {
			const species = Dex.species.get(base);
			const before = plain(species);
			const expected = format.onModifySpecies.call({dex: ServerDex, ruleTable: new Map(),
				clampIntRange: (n, min, max) => Math.max(min, Math.min(max, Math.floor(n)))},
			ServerDex.species.get(base), {set: {species: base, name: donor}});
			const actual = Dex.getCrossEvolutionSpecies(species, format.id, donor);
			for (const key of ['baseStats', 'types', 'abilities', 'bst']) assert.deepEqual(plain(actual[key]), plain(expected[key]), `${base} / ${donor}: ${key}`);
			assert.deepEqual(plain(species), before);
		}
	});

	it('rejects incompatible stages, banned bases and restricted donors', () => {
		for (const [base, donor] of [['Pikachu', 'Gyarados'], ['Pichu', 'Dragonite'], ['Raichu', 'Gyarados'],
			['Scyther', 'Gyarados'], ['Pichu', 'Gallade'], ['Pichu', 'Pichu'], ['Pichu', 'MissingNo']]) {
			assert.equal(Dex.resolveCrossEvolution(Dex.species.get(base), 'gen9crossevolution', donor), null, `${base}/${donor}`);
		}
		assert(Dex.resolveCrossEvolution(Dex.species.get('Pichu'), 'gen9crossevolution', 'Gyarados'));
	});

	it('uses donor filters for displayed typing, stats and the selected set', () => {
		const search = new DexSearch('pokemon', 'gen9crossevolution', {species: 'Pichu'});
		search.find('into gyarados');
		assert(search.results.some(row => row[0] === 'into' && row[1] === 'gyarados'));
		search.selectResult();
		const pichu = search.dex.species.get('pichu');
		assert.deepEqual(plain(search.typedSearch.getTypes(pichu, search.filters)), ['Electric', 'Flying']);
		assert.equal(search.typedSearch.getBaseStats(pichu, search.filters).atk, 155);
		assert.deepEqual(plain(search.getPokemonSelection('Pichu')), {species: 'Pichu', nickname: 'Gyarados'});
		assert(!search.typedSearch.filter(['pokemon', 'pikachu'], search.filters));
		search.removeFilter();
		search.find('pichu into');
		search.selectResult();
		assert.deepEqual(plain(search.getPokemonSelection('Gyarados')), {species: 'Pichu', nickname: 'Gyarados'});
	});

	it('refreshes donor abilities and additional moves after editing the nickname', () => {
		const set = {species: 'Pichu', name: 'Gyarados', moves: []};
		const ability = new DexSearch('ability', 'gen9crossevolution', set);
		ability.find('');
		assert(ability.results.some(row => row[0] === 'ability' && row[1] === 'intimidate'));
		set.name = 'Milotic';
		ability.find('');
		assert(ability.results.some(row => row[0] === 'ability' && row[1] === 'marvelscale'));
		const moves = new DexSearch('move', 'gen9crossevolution', set);
		moves.find('recover');
		assert.equal(moves.illegalLabel('recover'), null);
		moves.find('new');
		assert(moves.results.some(row => row[0] === 'moveflag' && row[1] === 'new'));
		moves.selectResult();
		assert(moves.typedSearch.filter(['move', 'recover'], moves.filters));
		set.name = 'Gyarados';
		moves.find('recover');
		assert.equal(moves.illegalLabel('recover'), 'Illegal');
	});
});

describe('Nature Swap teambuilder previews', () => {
	it('swaps only the nature affected base stats for every nature', () => {
		const species = Dex.species.get('Blissey');
		for (const [name, nature] of Object.entries(BattleNatures)) {
			const expected = {...species.baseStats};
			if (nature.plus && nature.minus) [expected[nature.plus], expected[nature.minus]] = [expected[nature.minus], expected[nature.plus]];
			assert.deepEqual(plain(Dex.getTeambuilderStats(species, 'gen9natureswap', {nature: name})), expected, name);
			assert.deepEqual(plain(Dex.getTeambuilderStats(species, 'gen9championsnatureswap', {nature: name})), expected, name);
		}
	});
});
