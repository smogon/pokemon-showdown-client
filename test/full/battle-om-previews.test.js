const assert = require('node:assert/strict');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {Battle: ServerBattle} = require('../../caches/pokemon-showdown/dist/sim/battle');
const {context: c} = createClientContext(['battle-scene-stub', 'battle', 'battle-tooltips']);
for (const [file, key] of [['pokedex', 'BattlePokedex'], ['moves', 'BattleMovedex'], ['items', 'BattleItems'],
	['abilities', 'BattleAbilities'], ['teambuilder-tables', 'BattleTeambuilderTable']]) {
	c[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
const plain = value => JSON.parse(JSON.stringify(value));

function preview(server, name, item = '') {
	const format = c.Dex.formats.get(server.format.name.split('@@@')[0]);
	const dex = c.Dex.forFormat(format.id);
	const tooltip = Object.create(c.BattleTooltips.prototype);
	tooltip.battle = {format, dex, tier: format.name, gen: 9, rules: {}};
	for (const line of server.log) if (line.startsWith('|rule|')) tooltip.battle.rules[line.slice(6).split(':')[0]] = 1;
	const pokemon = {name, item, megaItem: item, level: 100, volatiles: {}, getSpecies: () => dex.species.get(name)};
	return {tooltip, pokemon};
}

describe('Battle OM stat previews', () => {
	it('uses announced format types and deterministic Card Game typing without changing species data', () => {
		const species = c.Dex.species.get('Gengar');
		const pokemon = Object.create(c.Pokemon.prototype);
		Object.assign(pokemon, {side: {battle: {format: c.Dex.formats.get('gen9thecardgame')}}, volatiles: {},
			moddedType: [], turnstatuses: {}, getSpecies: () => species});
		assert.deepEqual(plain(pokemon.getTypeList()), ['Psychic', 'Dark']);
		assert.deepEqual(plain(species.types), ['Ghost', 'Poison']);
		pokemon.moddedType = ['Fire', 'Water'];
		assert.deepEqual(plain(pokemon.getTypeList()), ['Fire', 'Water']);
		pokemon.volatiles.typechange = ['typechange', 'Grass/Fairy/Steel'];
		assert.deepEqual(plain(pokemon.getTypeList()), ['Grass', 'Fairy', 'Steel']);
	});

	it('matches simulator base stats after mixed Mega evolution and stacked rules', () => {
		for (const prefix of ['gen9', 'gen9champions']) for (const name of ['Corviknight', 'Blissey', 'Magikarp', 'Regieleki']) {
			for (const extra of ['', ',Scalemons Mod', ',350 Cup Mod']) for (const nature of ['Serious', 'Brave', 'Jolly']) {
				const formatid = `${prefix}mixandmega@@@NatDex Mod,${prefix.includes('champions') ? 'Level Clause Mod,' : ''}` +
					`Bad n Boosted Mod,Flipped Mod,Tier Shift Mod${extra}`;
				const server = new ServerBattle({formatid, seed: [1, 2, 3, 4],
					p1: {name: 'a', team: [{species: name, nature, item: 'Absolite Z', moves: ['Splash'], level: 100,
						evs: {spe: prefix.includes('champions') ? 32 : 252}}]},
					p2: {name: 'b', team: [{species: 'Mew', moves: ['Splash'], level: 100}]},
				});
				try {
					server.makeChoices('team 1', 'team 1');
					server.makeChoices('move 1 mega', 'move 1');
					const actual = server.p1.pokemon[0];
					const {tooltip, pokemon} = preview(server, name, 'Absolite Z');
					pokemon.nature = nature;
					const candidates = plain(tooltip.getSpeedSpecies(pokemon));
					assert(candidates.some(candidate => JSON.stringify(candidate.baseStats) === JSON.stringify(actual.species.baseStats)),
						JSON.stringify({formatid, name, actual: actual.species.baseStats, candidates: candidates.map(s => s.baseStats)}));
					const range = tooltip.getSpeedRange(pokemon);
					assert(range.min <= actual.storedStats.spe && actual.storedStats.spe <= range.max,
						JSON.stringify({formatid, name, range, actual: actual.storedStats.spe}));
				} finally {
					server.destroy();
				}
			}
		}
	});

	it('uses level-independent Champions SPs unless Level Clause Mod is active', () => {
		const tooltip = Object.create(c.BattleTooltips.prototype);
		const format = c.Dex.formats.get('gen9championscustomgame');
		tooltip.battle = {format, tier: format.name, gen: 9, dex: c.Dex.forFormat(format.id), rules: {}};
		const pokemon = {name: 'Mew', level: 100, volatiles: {}, getSpecies: () => tooltip.battle.dex.species.get('Mew')};
		assert.equal(tooltip.getSpeedRange(pokemon).max, 167);
		tooltip.battle.rules['Level Clause Mod'] = 1;
		assert.equal(tooltip.getSpeedRange(pokemon).max, 328);
	});
});
