const assert = require('assert').strict;
const {describe, it, afterEach} = require('node:test');

window = global;

require('../play.pokemonshowdown.com/js/battle-dex-data.js');
require('../play.pokemonshowdown.com/js/battle-dex.js');
require('../play.pokemonshowdown.com/js/battle-scene-stub.js');
require('../play.pokemonshowdown.com/js/battle.js');

// Minimal sprite metadata, standing in for data/pokedex-mini.js and data/pokedex-mini-bw.js
window.BattlePokemonSprites = {
	garchomp: {num: 445, front: {w: 120, h: 100}, back: {w: 110, h: 90}},
};
window.BattlePokemonSpritesBW = {
	garchomp: {num: 445, front: {w: 90, h: 80}, back: {w: 85, h: 75}},
};

function spriteUrl(prefs, gen = 9) {
	window.PS = {prefs};
	return Dex.getSpriteData('Garchomp', true, {gen}).url;
}

describe('Sprite selection', () => {
	afterEach(() => {
		delete window.PS;
	});

	it('uses animated sprites by default', () => {
		assert.match(spriteUrl({}), /\/ani\/garchomp\.gif$/);
	});

	it('uses animated BW sprites with 2D sprites enabled', () => {
		assert.match(spriteUrl({bwgfx: true}), /\/gen5ani\/garchomp\.gif$/);
	});

	it('uses still sprites when idle animations are disabled', () => {
		assert.match(spriteUrl({noidleanim: true}), /\/gen5\/garchomp\.png$/);
	});

	it('uses still sprites when idle animations are disabled with 2D sprites enabled', () => {
		assert.match(spriteUrl({bwgfx: true, noidleanim: true}), /\/gen5\/garchomp\.png$/);
	});

	it('keeps earlier generation sprites unchanged when idle animations are disabled', () => {
		assert.match(spriteUrl({noidleanim: true}, 3), /\/gen3\/garchomp\.png$/);
	});
});
