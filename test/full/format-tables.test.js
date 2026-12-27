const assert = require('assert').strict;
const { describe, it } = require('node:test');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DATA = '../../play.pokemonshowdown.com/data';
const SERVER = '../../caches/pokemon-showdown/dist';

global.window = global;
global.BattlePokedex = require(`${DATA}/pokedex.js`).BattlePokedex;
global.BattleMovedex = require(`${DATA}/moves.js`).BattleMovedex;
global.BattleItems = require(`${DATA}/items.js`).BattleItems;
global.BattleAbilities = require(`${DATA}/abilities.js`).BattleAbilities;
global.BattleTypeChart = require(`${DATA}/typechart.js`).BattleTypeChart;
global.BattleAliases = require(`${DATA}/aliases.js`).BattleAliases;
global.BattleTeambuilderTable = require(`${DATA}/teambuilder-tables.js`).BattleTeambuilderTable;
Object.assign(global, require(`${DATA}/search-index.js`));

require('../../play.pokemonshowdown.com/js/battle-dex.js');
// this isn't a module, so it can't be loaded with `require`
vm.runInThisContext(fs.readFileSync(path.resolve(__dirname, '../../play.pokemonshowdown.com/js/battle-dex-search.js'), 'utf8'));
const DexSearch = vm.runInThisContext('DexSearch');
const { Dex } = global;

const { Dex: ServerDex } = require(path.resolve(__dirname, SERVER, 'sim/dex.js'));
ServerDex.includeModData();

const formats = ServerDex.formats.all().filter(format => format.effectType === 'Format');
const teambuilderFormats = formats.filter(format => !format.team);

/** IDs of the results, without headers and such */
function search(type, formatid, set) {
	const engine = new DexSearch(type, formatid, set);
	engine.find('');
	return engine.results.filter(([rowType]) => rowType === type).map(([, id]) => id);
}

describe('Format tables', () => {
	it('knows the mod of every format', () => {
		for (const { id, mod, team } of formats) {
			const format = Dex.formats.get(id);
			assert.equal(format.mod, mod, id);
			assert.equal(!!format.table, !team, id);
			if (!/^gen\d+$/.test(mod)) assert.equal(Dex.forFormat(id).modid, mod, id);
		}
	});

	it("has every mod's own Pokemon, moves, items, and abilities", () => {
		for (const mod of new Set(formats.map(format => format.mod))) {
			const serverDex = ServerDex.mod(mod);
			const dex = Dex.mod(mod);
			for (const { id, exists, gen, name, types, baseStats, abilities, isCosmeticForme } of serverDex.species.all()) {
				if (!exists || gen > serverDex.gen || isCosmeticForme) continue;
				const species = dex.species.get(id);
				assert.deepEqual([species.name, species.types, species.baseStats], [name, types, baseStats], `${mod} ${id}`);
				if (serverDex.gen >= 3) assert.deepEqual({ ...species.abilities }, { ...abilities }, `${mod} ${id}`);
			}
			for (const { id, exists, gen, name, type, basePower, category } of serverDex.moves.all()) {
				// the server uses the same ID for every type of Hidden Power
				if (!exists || gen > serverDex.gen || ServerDex.toID(name) !== id) continue;
				const move = dex.moves.get(id);
				assert.deepEqual(
					[move.name, move.type, move.basePower, move.category],
					[Dex.sanitizeName(name), type, basePower, category], `${mod} ${id}`
				);
			}
			for (const table of ['items', 'abilities']) {
				for (const { id, exists, gen, name } of serverDex[table].all()) {
					if (exists && gen <= serverDex.gen) assert.equal(dex[table].get(id).name, name, `${mod} ${id}`);
				}
			}
		}
	});

	it("doesn't list banned Pokemon", () => {
		for (const format of teambuilderFormats) {
			const ruleTable = ServerDex.formats.getRuleTable(format);
			const dex = ServerDex.forFormat(format);
			const pokemon = search('pokemon', format.id);
			assert.ok(pokemon.length, `${format.id} has no Pokemon`);
			const banned = pokemon.filter(id => ruleTable.isBannedSpecies(dex.species.get(id)));
			assert.deepEqual(banned, [], format.id);
		}
	});

	it('can search for things that only exist in a mod', () => {
		for (const format of teambuilderFormats) {
			const custom = Object.values(BattleTeambuilderTable[format.mod]?.overrideSpeciesData || {}).find(
				({ exists, name, forme }) => exists && !forme && !Dex.species.get(name).exists
			);
			if (!custom) continue;
			const id = ServerDex.toID(custom.name);
			const engine = new DexSearch('pokemon', format.id);
			engine.find(id);
			assert.ok(engine.results.some(([type, result]) => type === 'pokemon' && result === id), `${format.id} ${id}`);
			assert.ok(search('move', format.id, { species: custom.name, moves: [] }).length, `${format.id} ${id} has no moves`);
		}
	});

	it("doesn't list Pokemon that rules made of code don't allow", { skip: !Dex.formats.get('gen9metronomebattle').table }, () => {
		for (const id of search('pokemon', 'gen9metronomebattle')) {
			assert.ok(ServerDex.species.get(id).bst <= 625, id);
		}
		assert.deepEqual(search('move', 'gen9metronomebattle', { species: 'Pikachu', moves: [] }), ['metronome']);
	});

	it('gives Pokemon moves of their type in STABmons', { skip: !Dex.formats.get('gen9stabmons').table }, () => {
		const set = { species: 'Pikachu', moves: [] };
		const regularMoves = search('move', 'gen9ou', set);
		const moves = search('move', 'gen9stabmons', set);
		const { restricted } = Dex.formats.get('gen9stabmons').table;
		assert.ok(!regularMoves.includes('paraboliccharge'));
		assert.ok(moves.includes('paraboliccharge'));
		assert.ok(restricted.move.length);
		for (const id of restricted.move) assert.ok(!moves.includes(id) || regularMoves.includes(id), id);
	});
});
