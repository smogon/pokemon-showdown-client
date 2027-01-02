const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {Dex: ServerDex} = require('../../caches/pokemon-showdown/dist/sim/dex');

const {context} = createClientContext(['battle-dex-search', 'battle-team-editor', 'battle-tooltips', 'battle-searchresults']);
context.BattlePokedex = require('../../play.pokemonshowdown.com/data/pokedex').BattlePokedex;
context.BattleTeambuilderTable = require('../../play.pokemonshowdown.com/data/teambuilder-tables').BattleTeambuilderTable;
context.BattleMovedex = require('../../play.pokemonshowdown.com/data/moves').BattleMovedex;
context.BattleItems = require('../../play.pokemonshowdown.com/data/items').BattleItems;
context.BattleAbilities = require('../../play.pokemonshowdown.com/data/abilities').BattleAbilities;
context.BattleText = {en: require('../../play.pokemonshowdown.com/data/text/en').BattleText};
context.BattleLog = {escapeHTML: text => text};
context.Room = context.Popup = {extend(methods) { return {prototype: methods}; }};
context.jQuery = {};
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../play.pokemonshowdown.com/src/oldclient/client-teambuilder.js'), 'utf8'), context);
vm.runInContext(fs.readFileSync(path.resolve(__dirname, '../../play.pokemonshowdown.com/src/oldclient/search.js'), 'utf8'), context);
const {Dex} = context;
const plain = value => JSON.parse(JSON.stringify(value));
const modifiers = ['badnboosted', '350cup', 'flipped', 'scalemons', 'tiershift', 'reevolution'];

describe('OM teambuilder stats', () => {
	for (const prefix of ['gen9', 'gen9champions', 'gen9nationaldex', 'gen9championsnationaldex']) {
		for (const mod of modifiers) {
			it(`matches the server's ${prefix}${mod} base stats`, () => {
				const format = prefix + mod;
				const dex = ServerDex.mod(prefix.includes('champions') ? 'champions' : 'gen9');
				const clientDex = Dex.forFormat(format);
				const rule = dex.data.Rulesets[`${mod}mod`];
				const battle = {
					dex, toID: ServerDex.toID,
					clampIntRange: (n, min, max) => Math.max(min, Math.min(max, Math.floor(n))),
					ruleTable: new Set(prefix.includes('nationaldex') ? ['natdexmod'] : []),
				};
				for (const name of Object.keys(context.BattlePokedex)) {
					const species = dex.species.get(name);
					const clientSpecies = clientDex.species.get(name);
					if (!species.exists || !clientSpecies.exists || species.gen > 9) continue;
					const before = {...clientSpecies.baseStats};
					const expected = rule.onModifySpecies.call(battle, species, {set: {}}) || species;
					assert.deepEqual(plain(Dex.getTeambuilderStats(clientSpecies, format)), expected.baseStats, `${format}: ${name}`);
					assert.deepEqual(plain(clientSpecies.baseStats), before, `${format}: shared species changed`);
				}
			});
		}
	}

	it('includes 70 in Bad n Boosted and caps doubled 350 Cup stats', () => {
		const species = {...Dex.species.get('Mew'), baseStats: {hp: 69, atk: 70, def: 71, spa: 1, spd: 130, spe: 255}};
		assert.deepEqual(plain(Dex.getTeambuilderStats(species, 'gen9badnboosted')),
			{hp: 138, atk: 140, def: 71, spa: 2, spd: 130, spe: 255});
		const threshold = {...species, bst: 350, baseStats: {hp: 200, atk: 30, def: 30, spa: 30, spd: 30, spe: 30}};
		assert.equal(Dex.getTeambuilderStats(threshold, 'gen9350cup').hp, 255);
		assert.equal(Dex.getTeambuilderStats({...threshold, bst: 351}, 'gen9350cup').hp, 200);
	});

	it('uses Tier Shift item and ability restrictions only outside National Dex', () => {
		const species = Dex.species.get('Bulbasaur');
		for (const [set, boost] of [[{item: 'Light Clay'}, 15], [{item: 'Quick Claw'}, 20], [{ability: 'Drought'}, 20], [{item: 'Damp Rock'}, 25]]) {
			const stats = Dex.getTeambuilderStats(species, 'gen9tiershift', set);
			assert.equal(stats.hp, species.baseStats.hp);
			assert.equal(stats.atk, species.baseStats.atk + boost);
		}
		const stats = Dex.getTeambuilderStats(species, 'gen9nationaldextiershift', {item: 'Light Clay'});
		assert.equal(stats.atk, species.baseStats.atk + 30);
	});

	it('uses modified stats in both editors and in the spread guesser', () => {
		for (const prefix of ['gen9', 'gen9champions']) {
			for (const mod of modifiers) {
				const format = prefix + mod;
				const set = {species: 'Raichu', nature: 'Jolly', level: 50, evs: {spe: 32}, ivs: {spe: 31}};
				const dex = Dex.forFormat(format);
				const base = Dex.getTeambuilderStats(dex.species.get(set.species), format, set).spe;
				const expected = Math.floor((prefix.includes('champions') ? Dex.getChampionsStat('spe', base, 32, 50) :
					Math.floor((2 * base + 31 + 8) / 2 + 5)) * 1.1);
				const editor = {dex, format: Dex.formats.get(format), gen: 9};
				const legacy = {curTeam: {dex, format, gen: 9}};
				assert.equal(context.TeamEditorState.prototype.getStat.call(editor, 'spe', set, 31), expected, format);
				assert.equal(context.TeambuilderRoom.prototype.getStat.call(legacy, 'spe', set), expected, format);
				assert.equal(new context.BattleStatGuesser(format).getStat('spe', set), expected, format);
			}
		}
	});

	it('displays and sorts modified search stats, then clears them when the format changes', () => {
		const search = new context.DexSearch('pokemon', 'gen9badnboosted');
		const slowbro = Dex.species.get('Slowbro');
		const steelix = Dex.species.get('Steelix');
		assert.equal(search.getBaseStats(slowbro).spe, 60);
		assert.equal(search.getBaseStats(steelix).spe, 60);
		const results = [['pokemon', 'raichu'], ['pokemon', 'mantine']];
		search.typedSearch.sort(results, 'spe');
		assert.deepEqual(results.map(row => row[1]), ['mantine', 'raichu']);
		const renderer = Object.create(context.PSSearchResults.prototype);
		renderer.props = {search};
		renderer.URL_ROOT = '';
		assert.match(renderer.renderPokemonRowHTML(0, 'slowbro', 0, 0), /<em>Spe<\/em><br \/>60/);
		assert.match(context.BattleSearch.renderPokemonRow.call({engine: search}, slowbro, 0, 0), /<em>Spe<\/em><br \/>60/);
		search.setType('pokemon', 'gen9ou');
		assert.equal(search.getBaseStats(slowbro).spe, 30);
		assert.equal(Dex.species.get('Slowbro').baseStats.spe, 30);
	});
});


describe('Nature Swap final stats', () => {
	it('uses the swapped bases and only the positive nature multiplier in both clients', () => {
		const set = {species: 'Blissey', nature: 'Lax', level: 100, evs: {}, ivs: {}, moves: []};
		const format = Dex.formats.get('gen9natureswap');
		const editor = {dex: Dex, format, sets: [set], gen: 9};
		const legacy = {curTeam: {dex: Dex, format: format.id, gen: 9}, curSetList: [set]};
		for (const [stat, expected] of [['def', 336], ['spd', 56]]) {
			assert.equal(context.TeamEditorState.prototype.getStat.call(editor, stat, set, 31), expected);
			assert.equal(context.TeambuilderRoom.prototype.getStat.call(legacy, stat, set), expected);
			assert.equal(new context.BattleStatGuesser(format.id).getStat(stat, set), expected);
		}
		assert.equal(context.TeamEditorState.prototype.getStat.call(editor, 'spd', set, 31, 0, 0.9), 56);
	});
});


describe('Nature Swap spread optimization', () => {
	it('preserves final stats when comparing different base-stat swaps', () => {
		const set = {species: 'Blissey', nature: 'Lax', level: 100, evs: {hp: 8, def: 251, spd: 251}, ivs: {}, moves: []};
		const format = Dex.formats.get('gen9natureswap');
		const editor = {dex: Dex, format, sets: [set], gen: 9};
		const optimized = context.BattleStatOptimizer(set, format.id);
		assert(optimized && optimized.savedEVs >= 6);
		const nature = Object.values(context.BattleNatures).find(n => n.plus === optimized.plus && n.minus === optimized.minus).name;
		const candidate = {...set, nature, evs: optimized.evs};
		for (const stat of ['hp', 'atk', 'def', 'spa', 'spd', 'spe']) {
			assert(context.TeamEditorState.prototype.getStat.call(editor, stat, candidate, 31) >=
				context.TeamEditorState.prototype.getStat.call(editor, stat, set, 31), stat);
		}
	});
});
