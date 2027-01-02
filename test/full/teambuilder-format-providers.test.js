const assert = require('node:assert/strict');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {Dex: ServerDex} = require('../../caches/pokemon-showdown/dist/sim/dex');
const {context: c} = createClientContext(['battle-dex-search', 'battle-searchresults']);
for (const [file, key] of [['pokedex', 'BattlePokedex'], ['aliases', 'BattleAliases'], ['moves', 'BattleMovedex'],
	['items', 'BattleItems'], ['abilities', 'BattleAbilities'], ['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable']]) {
	c[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
Object.assign(c, require('../../play.pokemonshowdown.com/data/search-index'));
const {Dex, DexSearch} = c;
const plain = value => JSON.parse(JSON.stringify(value));
const make = (type, format, species, name) => new DexSearch(type, format, {species, name, moves: []});

describe('Native OM move and ability providers', () => {
	it('uses exactly the simulator-eligible Convergence donors, ignoring type order and banned donors', () => {
		const rules = ServerDex.formats.getRuleTable(ServerDex.formats.get('gen9convergence'));
		for (const name of ['Jolteon', 'Snorlax', 'Corviknight', 'Cramorant']) {
			const species = ServerDex.species.get(name);
			const expected = ServerDex.species.all().filter(s => (!s.isNonstandard || rules.has(`+tag:${s.isNonstandard.toLowerCase()}`)) &&
				!rules.isBannedSpecies(s) && s.types.length === species.types.length && s.types.every(t => species.types.includes(t)));
			assert.deepEqual(plain(Dex.getConvergenceDonors(Dex.species.get(name), 'gen9convergence').map(s => s.id)), expected.map(s => s.id));
		}
		const abilities = make('ability', 'gen9convergence', 'Jolteon');
		abilities.find('electromorphosis');
		assert.equal(abilities.illegalLabel('electromorphosis'), null);
		assert.equal(abilities.typedSearch.donors.electromorphosis, 'bellibolt');
		const moves = make('move', 'gen9convergence', 'Jolteon');
		moves.find('paraboliccharge');
		assert.equal(moves.illegalLabel('paraboliccharge'), null);
		assert(moves.typedSearch.donors.paraboliccharge);
		const normal = make('move', 'gen9convergence', 'Snorlax');
		normal.find('spore');
		assert.equal(normal.illegalLabel('spore'), 'Illegal');
	});

	it('replaces the Inheritance pool and refreshes it when the nickname changes', () => {
		const set = {species: 'Corviknight', name: 'Garganacl', moves: []};
		const moves = new DexSearch('move', 'gen9inheritance', set);
		moves.find('saltcure');
		assert.equal(moves.illegalLabel('saltcure'), null);
		assert.equal(moves.illegalLabel('roost'), 'Illegal');
		assert.equal(moves.typedSearch.donors.saltcure, 'garganacl');
		const abilities = new DexSearch('ability', 'gen9inheritance', set);
		abilities.find('purifyingsalt');
		assert.equal(abilities.illegalLabel('purifyingsalt'), null);
		assert.equal(abilities.illegalLabel('mirrorarmor'), 'Illegal');
		set.name = 'Pelipper';
		moves.find('saltcure');
		assert.equal(moves.illegalLabel('saltcure'), 'Illegal');
		abilities.find('drizzle');
		assert.equal(abilities.illegalLabel('drizzle'), 'Banned');
	});

	it('matches Frantic Fusions stats and combines abilities without sharing donor moves', () => {
		const set = {species: 'Corviknight', name: 'Garganacl', moves: []};
		const rule = ServerDex.formats.get('franticfusionsmod');
		const expected = rule.onModifySpecies.call({dex: ServerDex, clampIntRange: (n, a, b) => Math.max(a, Math.min(b, n))},
			ServerDex.species.get(set.species), {set});
		assert.deepEqual(plain(Dex.getTeambuilderStats(Dex.species.get(set.species), 'gen9franticfusions', set)), expected.baseStats);
		const abilities = new DexSearch('ability', 'gen9franticfusions', set);
		abilities.find('');
		for (const id of ['mirrorarmor', 'purifyingsalt']) assert.equal(abilities.illegalLabel(id), null);
		const moves = new DexSearch('move', 'gen9franticfusions', set);
		moves.find('saltcure');
		assert.equal(moves.illegalLabel('saltcure'), 'Illegal');
		const search = make('pokemon', 'gen9franticfusions', 'Corviknight');
		search.find('into garganacl');
		search.selectResult();
		assert.deepEqual(plain(search.getPokemonSelection('Corviknight')), {species: 'Corviknight', nickname: 'Garganacl'});
	});

	it('adds Alphabet Cup moves from pre-evolution initials and keeps restricted moves native-only', () => {
		const search = make('move', 'gen9alphabetcup', 'Corviknight');
		search.find('recover');
		assert.equal(search.illegalLabel('recover'), null, 'Rookidee contributes R');
		search.find('crunch');
		assert.equal(search.illegalLabel('crunch'), null);
		const restricted = c.BattleTeambuilderTable.omFormats.gen9alphabetcup.restrictedMoves;
		const native = make('move', 'gen9ou', 'Corviknight');
		native.find('');
		for (const id of restricted) if (native.illegalLabel(id)) assert.equal(search.illegalLabel(id), 'Illegal', id);
	});

	it('leaves Sketchmons movepools native and does not change Sketch itself', () => {
		const search = make('move', 'gen9sketchmons', 'Charizard');
		const native = make('move', 'gen9ou', 'Charizard');
		search.find('');
		native.find('');
		assert.deepEqual(plain(search.typedSearch.getBaseResults()), plain(native.typedSearch.getBaseResults()));
		search.find('new');
		assert(!search.results.some(row => row[0] === 'moveflag' && row[1] === 'new'));
		const smeargle = make('move', 'gen9ou', 'Smeargle');
		smeargle.find('icebeam');
		assert.equal(smeargle.illegalLabel('icebeam'), null);
	});

	it('takes the Typemons shared type from another member and refreshes when it changes', () => {
		const team = [{species: 'Charizard', moves: ['Ice Beam']}, {species: 'Corviknight', moves: []}];
		const search = new DexSearch('move', 'gen9typemons', team[1]);
		search.team = team;
		search.find('icebeam');
		assert.equal(search.illegalLabel('icebeam'), null);
		team[0].moves = ['Thunderbolt'];
		search.find('icebeam');
		assert.equal(search.illegalLabel('icebeam'), 'Illegal');
		assert.equal(search.illegalLabel('thunderbolt'), null);
	});

	it('groups banned Fortes separately from allowed native damaging moves', () => {
		const search = make('item', 'gen9fortemons', 'Corviknight');
		search.find('');
		assert(search.results.some(row => row[0] === 'move' && row[1] === 'bravebird'));
		assert(!search.results.some(row => row[0] === 'move' && row[1] === 'roost'));
		const banned = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Banned Fortemons Moves');
		assert(banned >= 0);
		assert(search.results.findIndex(row => row[0] === 'move' && row[1] === 'uturn') > banned);
		assert.equal(search.getDisplayIllegalLabel('uturn'), null);
		assert.equal(search.illegalLabel('uturn'), 'Banned');
		assert(!search.typedSearch.getForteMoves().includes('uturn'));
		// The new editor updates the held-item field while the user types.
		search.typedSearch.set.item = 'uturn';
		search.find('uturn');
		assert(search.results.some(row => row[0] === 'header' && row[1] === 'Banned Fortemons Moves'));
		search.find('bravebird');
		assert(search.results.some(row => row[0] === 'move' && row[1] === 'bravebird'));
		assert.equal(search.illegalLabel('bravebird'), null);
		assert.equal(search.filterLabel('move'), null);
		search.find('air');
		const lastMove = search.results.findLastIndex(row => row[0] === 'move');
		const firstItem = search.results.findIndex(row => row[0] === 'item');
		assert(lastMove >= 0 && firstItem > lastMove);
		const moves = make('move', 'gen9fortemons', 'Corviknight');
		moves.find('');
		assert(!moves.results.some(row => row[0] === 'header' && /useless/i.test(row[1])));
		assert(moves.results.some(row => row[0] === 'move' && row[1] === 'peck'));
	});
});

describe('Native OM stat, type and move previews', () => {
	it('applies Godly Gift by team slot and refreshes when the God changes', () => {
		const team = [{species: 'Groudon', moves: []}, {species: 'Corviknight', moves: []}];
		const species = Dex.species.get('Corviknight');
		assert.equal(Dex.getTeambuilderStats(species, 'gen9godlygift', team[1], team).atk, 150);
		const search = new DexSearch('pokemon', 'gen9godlygift', team[1]);
		search.team = team;
		search.teamIndex = 1;
		search.find('');
		assert.equal(search.getBaseStats(species).atk, 150);
		team[0].species = 'Kyogre';
		search.find('');
		assert.equal(search.getBaseStats(species).atk, 100);
	});

	it('uses the Champions in-battle donor form rather than the ordinary species', () => {
		const format = 'gen9championsgodlygift';
		assert.equal(Dex.getGodlyGiftDonor({species: 'Medicham', moves: []}, format), null);
		assert.equal(Dex.getGodlyGiftDonor({species: 'Baxcalibur', moves: []}, format), null);
		assert.equal(Dex.getGodlyGiftDonor({species: 'Palafin', ability: 'Zero to Hero', moves: []}, format).id, 'palafinhero');
		const mega = {species: 'Garchomp', item: 'Garchompite', moves: []};
		assert.equal(Dex.getGodlyGiftDonor(mega, format).id, 'garchompmega');
		const team = [{species: 'Corviknight', moves: []}, mega];
		assert.equal(Dex.getTeambuilderStats(Dex.forFormat(format).species.get('Corviknight'), format, team[0], team).hp, 108);
	});

	it('adds Bonus Type and maps Card Game typing without changing the dex', () => {
		const species = Dex.species.get('Charizard');
		assert.deepEqual(plain(Dex.getTeambuilderTypes(species, 'gen9bonustype', {teraType: 'Grass'})), ['Fire', 'Flying', 'Grass']);
		assert.deepEqual(plain(Dex.getTeambuilderTypes(species, 'gen9thecardgame')), ['Fire', 'Normal']);
		assert.deepEqual(plain(species.types), ['Fire', 'Flying']);
	});

	it('uses effective move types and categories for both displayed moves and filters', () => {
		const set = {species: 'Charizard', moves: ['Thunderbolt', 'Earthquake']};
		const search = new DexSearch('move', 'gen9revelationmons', set);
		search.moveSlot = 0;
		search.find('');
		assert.equal(search.getMove('thunderbolt').type, 'Fire');
		assert(search.typedSearch.filter(['move', 'thunderbolt'], [['type', 'Fire']]));
		search.moveSlot = 1;
		search.find('');
		assert.equal(search.getMove('earthquake').type, 'Flying');
		assert.equal(search.getMove('weatherball').type, 'Normal');
		assert.equal(Dex.getTeambuilderMove(Dex.moves.get('earthquake'), 'gen9categoryswap').category, 'Special');
		assert.equal(Dex.getTeambuilderMove(Dex.moves.get('flamethrower'), 'gen9typesplit').category, 'Special');
		assert.equal(Dex.getTeambuilderMove(Dex.moves.get('shadowball'), 'gen9typesplit').category, 'Physical');
		assert.equal(Dex.getTeambuilderMove(Dex.moves.get('icebeam'), 'gen9thecardgame').type, 'Water');
	});

	it('honors format move unbans and Champions AAA ability bans', () => {
		assert(Dex.isTeambuilderMoveAvailable(Dex.moves.get('Blazing Torque'), 'gen9typemons'));
		assert(!Dex.isTeambuilderMoveAvailable(Dex.moves.get('Blazing Torque'), 'gen9ou'));
		const search = make('ability', 'gen9championsalmostanyability', 'Corviknight');
		search.find('hugepower');
		assert.equal(search.illegalLabel('hugepower'), 'Banned');
		const team = [{species: 'Groudon', moves: []}, {species: 'Corviknight', moves: []}];
		const pokemon = new DexSearch('pokemon', 'gen9godlygift', team[1]);
		pokemon.team = team;
		pokemon.teamIndex = 1;
		assert(pokemon.isGodCandidate('kyogre'));
		assert.equal(pokemon.getDisplayIllegalLabel('kyogre'), null);
	});

	it('only suggests matchups when explicitly requested, including aliases and negation', () => {
		const search = new DexSearch('pokemon', 'gen9ou');
		for (const query of ['fire', 'water', 'wea', 'res']) {
			search.find(query);
			assert(!search.results.some(row => ['weak', 'resists'].includes(row[0])), query);
		}
		for (const query of ['weak', 'resists', '!weak fire', 'fire weak', 'fire resist']) {
			search.find(query);
			assert(search.results.some(row => ['weak', 'resists'].includes(row[0])), query);
		}
	});
});
