const assert = require('node:assert/strict');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {context: c} = createClientContext(['battle-dex-search']);
for (const [file, key] of [['pokedex', 'BattlePokedex'], ['aliases', 'BattleAliases'], ['moves', 'BattleMovedex'],
	['items', 'BattleItems'], ['abilities', 'BattleAbilities'], ['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable']]) {
	c[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
Object.assign(c, require('../../play.pokemonshowdown.com/data/search-index'));
const {Dex, DexSearch} = c;
const plain = value => JSON.parse(JSON.stringify(value));

describe('Format-specific teambuilder regression audit', () => {
	it('uses the donor chip for move filters in both directions, including OR branches', () => {
		for (const [format, row, filter, move] of [
			['gen9crossevolution', 'pichu', ['into', 'gyarados'], 'waterfall'],
			['gen9crossevolution', 'gyarados', ['from', 'pichu'], 'nuzzle'],
			['gen9inheritance', 'corviknight', ['into', 'pelipper'], 'hurricane'],
		]) {
			const set = {species: 'Pichu', name: 'Garganacl', moves: []};
			const search = new DexSearch('pokemon', format, set);
			const filters = [filter, ['move', move]];
			assert(search.typedSearch.filter(['pokemon', row], filters), `${format}/${filter}/${move}`);
			const or = encodeURIComponent(JSON.stringify([['move', move], ['move', 'sacredfire']]));
			assert(search.typedSearch.filter(['pokemon', row], [filter, ['or', or]]));
			assert.equal(set.name, 'Garganacl');
		}
	});

	it('never leaks the old donor ability into a new donor chip', () => {
		const search = new DexSearch('pokemon', 'gen9inheritance', {species: 'Corviknight', name: 'Garganacl', moves: []});
		assert(!search.typedSearch.filter(['pokemon', 'corviknight'], [['into', 'pelipper'], ['ability', 'Purifying Salt']]));
		assert(search.typedSearch.filter(['pokemon', 'corviknight'], [['into', 'pelipper'], ['ability', 'Keen Eye']]));
	});


	it('does not match globally banned moves or abilities in OM Pokémon filters', () => {
		const search = new DexSearch('pokemon', 'gen9inheritance', {species: 'Corviknight', name: 'Pelipper', moves: []});
		assert(!search.typedSearch.filter(['pokemon', 'corviknight'], [['ability', 'Drizzle']]));
		const alphabet = new DexSearch('pokemon', 'gen9alphabetcup', {species: 'Gengar', moves: []});
		assert(!alphabet.typedSearch.filter(['pokemon', 'gengar'], [['move', 'hypnosis']]));
	});

	it('refreshes Tier Shift stats when the held item or ability changes', () => {
		const set = {species: 'Bulbasaur', item: 'Light Clay', moves: []};
		const search = new DexSearch('pokemon', 'gen9tiershift', set);
		const species = Dex.species.get('Bulbasaur');
		assert.equal(search.getBaseStats(species).atk, species.baseStats.atk + 15);
		set.item = 'Leftovers';
		search.find('');
		assert.equal(search.getBaseStats(species).atk, species.baseStats.atk + 30);
		set.ability = 'Drought';
		search.find('');
		assert.equal(search.getBaseStats(species).atk, species.baseStats.atk + 20);
	});

	it('keeps typed move restrictions scoped to the Revelationmons slots', () => {
		const search = new DexSearch('move', 'gen9revelationmons', {species: 'Corviknight', moves: []});
		for (const slot of [0, 1]) {
			search.moveSlot = slot;
			search.find('u-turn');
			assert(search.results.some(row => row[0] === 'header' && row[1] === 'Restricted Moves'));
			assert.equal(search.illegalLabel('uturn'), 'Restricted');
			assert.equal(search.getDisplayIllegalLabel('uturn'), null);
		}
		search.moveSlot = 2;
		search.find('u-turn');
		assert(!search.results.some(row => row[0] === 'header' && row[1] === 'Restricted Moves'));
		assert.equal(search.illegalLabel('uturn'), null);
	});

	it('uses Type: Null as an Alphabet Cup predecessor of the Silvally formes', () => {
		const search = new DexSearch('move', 'gen9nationaldexalphabetcup', {species: 'Silvally-Fire', moves: []});
		search.find('thundercage');
		assert.equal(search.illegalLabel('thundercage'), null);
	});

	it('keeps the last server Typemons rules after its ladder rotates out', () => {
		const data = Dex.getTeambuilderFormatData('gen9typemons');
		assert(data);
		assert(data.mods.includes('typemons'));
		assert(data.unbannedMoves.includes('blazingtorque'));
		assert(data.restrictedMoves.includes('wickedtorque'));
		assert(Dex.getTeambuilderBannedMoves('gen9typemons').includes('batonpass'));
	});

	it('ignores banned and unavailable moves when choosing the shared Typemons type', () => {
		const team = [{species: 'Charizard', moves: ['Baton Pass', 'Ice Beam']}, {species: 'Corviknight', moves: []}];
		const search = new DexSearch('move', 'gen9typemons', team[1]);
		search.team = team;
		search.find('icebeam');
		assert.equal(search.illegalLabel('icebeam'), null);
		assert.equal(search.illegalLabel('lastresort'), 'Illegal');
	});

	it('groups searched banned abilities and shows the planned MnM ability', () => {
		const abilities = new DexSearch('ability', 'gen9championsalmostanyability', 'Corviknight');
		abilities.find('hugepower');
		assert(abilities.results.some(row => row[0] === 'header' && row[1] === 'Banned Abilities'));
		const set = {species: 'Dragonite', item: 'Altarianite', moves: []};
		const search = new DexSearch('ability', 'gen9mixandmega', set);
		search.find('');
		assert(search.results.some(row => row[0] === 'html' && row[1].includes('Pixilate')));
		set.item = 'Salamencite';
		search.find('');
		assert(search.results.some(row => row[0] === 'html' && row[1].includes('Aerilate')));
		assert(!search.results.some(row => row[0] === 'html' && row[1].includes('Pixilate')));
	});

	it('shows the same Bonus Type in candidate rows and type filters', () => {
		const search = new DexSearch('pokemon', 'gen9bonustype', {species: 'Charizard', teraType: 'Grass', moves: []});
		assert.deepEqual(plain(search.getDisplayTypes(Dex.species.get('Charizard'))), ['Fire', 'Flying', 'Grass']);
		assert(search.typedSearch.filter(['pokemon', 'charizard'], [['type', 'Grass']]));
	});

	it('retains STABmons pre-evolution, historical typing and unobtainable move grants', () => {
		for (const format of ['gen9stabmons', 'gen9nationaldexstabmons', 'gen9championsnationaldexstabmons']) {
			const search = new DexSearch('move', format, {species: 'Tyranitar', moves: []});
			search.find('shoreup');
			assert.equal(search.illegalLabel('shoreup'), null, format);
		}
		for (const format of ['gen9nationaldexstabmons', 'gen9championsnationaldexstabmons']) {
			const search = new DexSearch('move', format, {species: 'Clefable', moves: []});
			search.find('growth');
			assert.equal(search.illegalLabel('growth'), null, format);
		}
		const champions = new DexSearch('move', 'gen9championsstabmons', {species: 'Tyranitar', moves: []});
		champions.find('shoreup');
		assert.equal(champions.illegalLabel('shoreup'), 'Illegal');
		const rotom = new DexSearch('move', 'gen9championsstabmons', {species: 'Rotom-Fan', moves: []});
		rotom.find('hurricane');
		assert.equal(rotom.illegalLabel('hurricane'), null);
		assert.equal(rotom.illegalLabel('blueflare'), 'Illegal');
		const ash = new DexSearch('move', 'gen9championsstabmons', {species: 'Greninja-Ash', moves: []});
		ash.find('aquacutter');
		assert.equal(ash.illegalLabel('aquacutter'), null);
		const mega = new DexSearch('move', 'gen9championsstabmons', {species: 'Meganium-Mega', moves: []});
		mega.find('lightofruin');
		assert.equal(mega.illegalLabel('lightofruin'), 'Illegal');
		const normal = new DexSearch('move', 'gen9stabmons', {species: 'Maushold', moves: []});
		normal.find('cut');
		assert.equal(normal.illegalLabel('cut'), null);
	});
});
