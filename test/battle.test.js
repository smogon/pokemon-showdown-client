const assert = require('assert').strict;
const {describe, it} = require('node:test');

window = global;

require('../play.pokemonshowdown.com/js/battle-dex.js');
require('../play.pokemonshowdown.com/js/battle-scene-stub.js');
// global.BattleText = require('../play.pokemonshowdown.com/data/text/en.js').BattleText;
require('../play.pokemonshowdown.com/js/battle-text-parser.js');
require('../play.pokemonshowdown.com/js/battle.js');

describe('Battle', () => {

	it('clears the disguise\'s displayed type when Illusion ends', () => {
		const battle = new Battle({debug: true, log: [
			'|gen|9',
			'|start',
			'|switch|p1a: Hydrapple|Hydrapple, L83, M|312/312',
			'|turn|11',
			'|-terastallize|p1a: Hydrapple|Steel',
			'|switch|p1a: Hawlucha|Hawlucha, L78, M|256/256',
			'|turn|20',
			'|faint|p1a: Hawlucha',
			'|switch|p1a: Hydrapple|Hydrapple, L83, M|235/235',
			'|-damage|p1a: Hydrapple|206/235|[from] Stealth Rock',
			'|-start|p1a: Hydrapple|typechange|Steel|[silent]',
			'|turn|21',
		]});
		assert.deepEqual(battle.p1.active[0].getTypeList(), ['Steel']);
		battle.addBatch([
			'|-damage|p1a: Hydrapple|134/235',
			'|replace|p1a: Zoroark|Zoroark, L83, M',
			'|-end|p1a: Zoroark|Illusion',
		]);
		const zoroark = battle.p1.active[0];
		assert.equal(zoroark.speciesForme, 'Zoroark');
		assert.equal(zoroark.volatiles.typechange, undefined);
		assert.equal(zoroark.terastallized, '');
		assert.equal(zoroark.teraType, '');
		assert.equal(battle.p1.pokemon[0].terastallized, 'Steel');
	});

	it('preserves a move-induced type change when Illusion ends', () => {
		const battle = new Battle({debug: true, log: [
			'|gen|9',
			'|start',
			'|switch|p1a: Hydrapple|Hydrapple, L83, M|235/235',
			'|-start|p1a: Hydrapple|typechange|Steel|[silent]',
			'|-start|p1a: Hydrapple|typechange|Water|[from] move: Soak',
			'|replace|p1a: Zoroark|Zoroark, L83, M',
			'|-end|p1a: Zoroark|Illusion',
		]});
		assert.deepEqual(battle.p1.active[0].getTypeList(), ['Water']);
	});

	it('preserves actual Terastallization when Illusion ends', () => {
		const battle = new Battle({debug: true, log: [
			'|gen|9',
			'|start',
			'|switch|p1a: Hydrapple|Hydrapple, L83, M|235/235',
			'|-terastallize|p1a: Hydrapple|Ghost',
			'|replace|p1a: Zoroark|Zoroark, L83, M',
			'|-end|p1a: Zoroark|Illusion',
		]});
		const zoroark = battle.p1.active[0];
		assert.equal(zoroark.terastallized, 'Ghost');
		assert.equal(zoroark.teraType, 'Ghost');
		assert.deepEqual(zoroark.getTypeList(), ['Ghost']);
	});

	for (const skip of [false, true]) {
		it(`releases Commander when Dondozo faints (${skip ? 'skipping' : 'playing'})`, () => {
			const battle = new Battle({debug: true, log: [
				'|gametype|doubles',
				'|gen|9',
				'|start',
				'|switch|p1a: Tatsugiri|Tatsugiri|100/100',
				'|switch|p1b: Dondozo|Dondozo|100/100',
				'|switch|p2a: Pikachu|Pikachu|100/100',
				'|turn|1',
			]});
			const [tatsugiri, dondozo] = battle.p1.active;
			const transitions = [];
			battle.scene.addEffect = (pokemon, id) => {
				if (id === 'commanding') transitions.push([pokemon, pokemon.volatiles.commanding[1], battle.scene.animating]);
			};
			battle.scene.removeEffect = (pokemon, id) => {
				if (id === 'commanding') transitions.push([pokemon, null, battle.scene.animating]);
			};
			battle.scene.animating = true;
			battle.scene.animationOff = () => { battle.scene.animating = false; };
			battle.scene.animationOn = () => { battle.scene.animating = true; };
			if (skip) battle.pause();
			battle.addBatch([
				'|-activate|p1a: Tatsugiri|ability: Commander|[of] p1b: Dondozo',
				'|faint|p2a: Pikachu',
				'|turn|2',
			]);
			if (skip) battle.skipTurn();
			assert.equal(tatsugiri.volatiles.commanding[1], dondozo);
			assert.deepEqual(transitions, [[tatsugiri, dondozo, !skip]]);

			battle.addBatch(['|faint|p1b: Dondozo', '|turn|3']);
			if (skip) battle.skipTurn();
			assert.equal(tatsugiri.volatiles.commanding, undefined);
			assert.deepEqual(transitions, [[tatsugiri, dondozo, !skip], [tatsugiri, null, !skip]]);
		});
	}

	it('stays caught up when resetting mid-turn after Volt Switch', () => {
		const battle = new Battle({debug: true, log: [
			'|start',
			'|switch|p1a: Pikachu|Pikachu|100/100',
			'|switch|p2a: Eevee|Eevee|100/100',
			'|turn|1',
			'|move|p1a: Pikachu|Volt Switch|p2a: Eevee',
			'|-damage|p2a: Eevee|74/100',
		]});
		battle.pause();
		battle.resetToCurrentTurn();
		assert.equal(battle.p2.active[0].hp, 74);
		assert.equal(battle.atQueueEnd, true);
	});

	it('refreshes the active Pokémon tooltip during playback and when it catches up', () => {
		const battle = new Battle({debug: true, log: ['|start', '|turn|1']});
		const refreshes = [];
		battle.scene.tooltips = {
			refreshActivePokemonTooltip() {
				refreshes.push(battle.atQueueEnd);
			},
		};
		battle.scene.interruptionCount = 0;
		let finishAnimation;
		battle.scene.finishAnimations = () => {
			battle.scene.finishAnimations = () => undefined;
			return {done(callback) { finishAnimation = callback; }};
		};

		battle.addBatch(['|turn|2']);
		assert.deepEqual(refreshes, [false]);
		finishAnimation();
		assert.deepEqual(refreshes, [false, true]);
	});

	it('uses the private team state that matches the battle messages being played', () => {
		const battle = new Battle({debug: true, log: [
			'|gen|9', '|start', '|switch|p1a: Pikachu|Pikachu|211/211',
			'|switch|p2a: Gliscor|Gliscor|100/100', '|turn|1',
		]});
		const pikachu = battle.p1.active[0];
		const gliscor = battle.p2.active[0];
		const pikachuData = {...battle.parseDetails('Pikachu', 'p1: Pikachu', 'Pikachu'), item: 'lightball'};
		const eeveeData = {...battle.parseDetails('Eevee', 'p1: Eevee', 'Eevee'), item: 'eviolite'};
		battle.setMyPokemon([pikachuData, eeveeData]);

		battle.scene.interruptionCount = 0;
		let finishAnimation;
		battle.scene.finishAnimations = () => ({done(callback) { finishAnimation = callback; }});
		battle.addBatch([
			'|move|p2a: Gliscor|Knock Off|p1a: Pikachu',
			'|-damage|p1a: Pikachu|170/211',
			'|-enditem|p1a: Pikachu|Light Ball|[from] move: Knock Off|[of] p2a: Gliscor',
			'|switch|p1a: Eevee|Eevee|251/251',
			'|turn|2',
		]);
		battle.setMyPokemon([{...eeveeData, item: 'leftovers'}, {...pikachuData, item: ''}]);
		assert.equal(battle.getDisplayedPokemon(pikachu).item, 'lightball');
		assert.equal(battle.getDisplayedPokemon(gliscor), null);

		while (!pikachu.prevItem && !battle.atQueueEnd) finishAnimation();
		assert.equal(battle.getDisplayedPokemon(pikachu).item, '');
		assert.equal(battle.getDisplayedPokemon(pikachu).hp, 170);

		while (battle.p1.active[0] === pikachu && !battle.atQueueEnd) finishAnimation();
		const eevee = battle.p1.active[0];
		assert.equal(battle.getDisplayedPokemon(eevee).item, 'eviolite');
		while (!battle.atQueueEnd) finishAnimation();
		assert.equal(battle.getDisplayedPokemon(eevee).item, 'leftovers');
	});

	it('keeps a finished battle ended when resetting with pending chat', () => {
		const battle = new Battle({debug: true, log: ['|start', '|turn|1', '|win|Alice']});
		battle.pause();
		battle.addBatch(['|c| Alice|gg']);
		assert.equal(battle.atQueueEnd, false);
		battle.resetToCurrentTurn();
		assert.equal(battle.ended, true);
	});

	it('preserves chat scrollback when changing viewpoint before catching up', () => {
		const battle = new Battle({paused: true, debug: true});
		const messages = [];
		const pendingMessages = [];
		battle.scene.log.add = (args, kwargs, preempt) => {
			if (args[0] === 'c') (preempt ? pendingMessages : messages).push(args[2]);
		};
		battle.scene.reset = () => {
			messages.length = 0;
			pendingMessages.length = 0;
		};
		battle.scene.preemptCatchup = () => {
			if (pendingMessages.length) messages.push(pendingMessages.shift());
		};
		battle.addBatch([
			'|start',
			'|turn|1',
			'|c| Player|Earlier message',
			'|turn|2',
			'|c| Player|Latest message',
		]);
		assert.equal(battle.turn, 0);
		assert.deepEqual(pendingMessages, ['Earlier message', 'Latest message']);

		battle.setViewpoint('p2');
		battle.seekTurn(Infinity);
		assert.equal(battle.turn, 2);
		assert.deepEqual(messages, ['Earlier message', 'Latest message']);
		assert.deepEqual(pendingMessages, []);

		battle.addBatch(['|c| Player|New message']);
		assert.deepEqual(pendingMessages, ['New message']);
		battle.play();
		assert.deepEqual(messages, ['Earlier message', 'Latest message', 'New message']);
		assert.deepEqual(pendingMessages, []);
	});

	it('should process a bunch of messages properly', () => {
		let battle = new Battle({
			debug: true,
			log: [
				"|init|battle",
				"|title|FOO vs. BAR",
				"|j|FOO",
				"|j|BAR",
				"|request|",
				"|player|p1|FOO|169",
				"|player|p2|BAR|265",
				"|teamsize|p1|6",
				"|teamsize|p2|6",
				"|gametype|singles",
				"|gen|7",
				"|tier|[Gen 7] Random Battle",
				"|rated|",
				"|seed|",
				"|rule|Sleep Clause Mod: Limit one foe put to sleep",
				"|rule|HP Percentage Mod: HP is shown in percentages",
				"|",
				"|start",
				"|switch|p1a: Leafeon|Leafeon, L83, F|100/100",
				"|switch|p2a: Gliscor|Gliscor, L77, F|242/242",
				"|turn|1",
			],
		});

		let p1 = battle.sides[0];
		let p2 = battle.sides[1];

		assert(p1.name === 'FOO');
		let p1leafeon = p1.pokemon[0];
		assert(p1leafeon.ident === 'p1: Leafeon');
		assert(p1leafeon.details === 'Leafeon, L83, F');
		assert(p1leafeon.hp === 100);
		assert(p1leafeon.maxhp === 100);
		assert(p1leafeon.isActive());
		assert.deepEqual(p1leafeon.moveTrack, []);

		assert(p2.name === 'BAR');
		let p2gliscor = p2.pokemon[0];
		assert(p2gliscor.ident === 'p2: Gliscor');
		assert(p2gliscor.details === 'Gliscor, L77, F');
		assert(p2gliscor.hp === 242);
		assert(p2gliscor.maxhp === 242);
		assert(p2gliscor.isActive());
		assert.deepEqual(p2gliscor.moveTrack, []);

		for (const line of [
			"|",
			"|switch|p2a: Kyurem|Kyurem-White, L73|303/303",
			"|-ability|p2a: Kyurem|Turboblaze",
			"|move|p1a: Leafeon|Knock Off|p2a: Kyurem",
			"|-damage|p2a: Kyurem|226/303",
			"|-enditem|p2a: Kyurem|Leftovers|[from] move: Knock Off|[of] p1a: Leafeon",
			"|",
			"|upkeep",
			"|turn|2",
			"|inactive|Time left: 150 sec this turn | 740 sec total",
		]) {
			battle.add(line);
		}

		assert(!p2gliscor.isActive());
		let p2kyurem = p2.pokemon[1];
		assert(p2kyurem.ident === 'p2: Kyurem');
		assert(p2kyurem.details === 'Kyurem-White, L73');
		assert(p2kyurem.hp === 226);
		assert(p2kyurem.maxhp === 303);
		assert(p2kyurem.isActive());
		assert(p2kyurem.item === '');
		assert(p2kyurem.prevItem === 'Leftovers');

		assert.deepEqual(p1leafeon.moveTrack, [['Knock Off', 1]]);
	});
});

describe('Battle.getPokemon', () => {
	it('returns null for missing protocol targets', () => {
		const battle = new Battle({debug: true});
		for (const id of [undefined, '', '??', 'null', 'false']) {
			assert.equal(battle.getPokemon(id), null, String(id));
		}
	});

	it('follows the current slots after Ally Switch, even for identical Pokémon', () => {
		const battle = new Battle({debug: true, log: [
			'|gametype|doubles',
			'|start',
			'|switch|p1a: Ditto|Ditto|100/100',
			'|switch|p1b: Ditto|Ditto|100/100',
			'|switch|p2a: Ditto|Ditto|100/100',
		]});
		const [first, second] = battle.p1.active;
		battle.add('|swap|p1a: Ditto|1|[from] move: Ally Switch');
		assert.equal(battle.getPokemon('p1a: Ditto'), second);
		assert.equal(battle.getPokemon('p1b: Ditto'), first);
		assert.equal(battle.getPokemon('p2a: Ditto'), battle.p2.active[0]);
		// Spread move animations only have the target's slot.
		assert.equal(battle.getPokemon('p1b: ?'), first);
	});

	it('finds a fainted ally by its old slot without moving its namesake', () => {
		const battle = new Battle({debug: true, log: [
			'|gametype|doubles',
			'|start',
			'|switch|p1a: Ditto|Ditto|100/100',
			'|switch|p1b: Ditto|Ditto|100/100',
		]});
		const [survivor, ally] = battle.p1.active;
		battle.add('|faint|p1b: Ditto');
		assert.equal(battle.getPokemon('p1b: Ditto'), ally);
		assert.equal(battle.getPokemon('p1: Ditto'), ally);
		assert.equal(survivor.slot, 0);
		assert.equal(battle.p1.active[1], null);
	});

	it('keeps a transformed Receiver in its slot when a same-named ally faints', () => {
		const battle = new Battle({debug: true, log: [
			'|gametype|doubles',
			'|gen|9',
			'|start',
			'|switch|p1a: Ditto|Ditto|300/300',
			'|switch|p1b: Ditto|Ditto|300/300',
			'|switch|p2a: Passimian|Passimian, F|404/404',
			'|switch|p2b: Geodude|Geodude, M|284/284',
			'|-transform|p1a: Ditto|p2a: Passimian|[from] ability: Imposter',
			'|-transform|p1b: Ditto|p2b: Geodude|[from] ability: Imposter',
			'|faint|p1b: Ditto',
			'|-ability|p1a: Ditto|Sturdy|[from] ability: Receiver|[of] p1b: Ditto',
			'|move|p1a: Ditto|Seismic Toss|p2a: Passimian',
		]});
		const ditto = battle.p1.active[0];
		assert.equal(ditto.slot, 0);
		assert.equal(battle.p1.active[1], null);
		assert.equal(ditto.getSpeciesForme(), 'Passimian');
		assert.equal(ditto.ability, 'Sturdy');
	});

	it('only matches inactive Pokémon by name in modern logs', () => {
		const battle = new Battle({debug: true, log: [
			'|gametype|doubles',
			'|start',
			'|switch|p1a: Pikachu|Pikachu|100/100',
			'|switch|p1b: Eevee|Eevee|100/100',
		]});
		const pikachu = battle.p1.active[0];
		assert.equal(battle.getPokemon('p1: Pikachu'), null);
		battle.add('|faint|p1b: Eevee');
		assert.equal(battle.getPokemon('p1b: Pikachu'), null);
		assert.equal(pikachu.slot, 0);
		battle.add('|switch|p1a: Raichu|Raichu|100/100');
		assert.equal(battle.getPokemon('p1: Pikachu'), pikachu);
	});

	it('can match active Pokémon by name in old replays without gametype', () => {
		const battle = new Battle({debug: true, log: [
			'|start',
			'|switch|p1: Pikachu|Pikachu|100/100',
		]});
		assert.equal(battle.getPokemon('p1: Pikachu'), battle.p1.pokemon[0]);
	});

	it('skips a healthy benched namesake when looking up a Revival Blessing target', () => {
		const battle = new Battle({debug: true, log: [
			'|gametype|singles',
			'|start',
			'|switch|p1a: Sparky|Pikachu|100/100',
			'|switch|p1a: Sparky|Raichu|100/100',
		]});
		const raichu = battle.p1.active[0];
		battle.add('|faint|p1a: Sparky');
		battle.add('|switch|p1a: Pawmot|Pawmot|100/100');
		assert.equal(battle.getPokemon('p1: Sparky', true), raichu);
		battle.add('|-heal|p1: Sparky|50/100|[from] move: Revival Blessing');
		assert.equal(raichu.hp, 50);
		assert.equal(raichu.fainted, false);
		assert.equal(battle.getPokemon('p1: Sparky', true), null);
	});
});

describe('Text parser', () => {
	it.skip('should process messages correctly', () => {
		let parser = new BattleTextParser();

		assert.equal(parser.extractMessage(`|-activate|p2a: Cool.|move: Skill Swap|Speed Boost|Cute Charm|[of] p1a: Speedy`), `[The opposing Cool.'s Speed Boost]
[Speedy's Cute Charm]
  The opposing Cool. swapped Abilities with its target!
`);
		assert.equal(parser.extractMessage(`|-activate|p2a: Cool.|move: Skill Swap|p1a: Speedy|[ability]Speed Boost|[ability2]Cute Charm`), `[The opposing Cool.'s Speed Boost]
[Speedy's Cute Charm]
  The opposing Cool. swapped Abilities with its target!
`);
		assert.equal(parser.extractMessage(`|move|p2a: Palkia|Swagger|p1a: Shroomish
|-boost|p1a: Shroomish|atk|2
|-start|p1a: Shroomish|confusion
|-activate|p1a: Shroomish|confusion
|move|p1a: Shroomish|Power-Up Punch|p2a: Palkia
`), `
The opposing Palkia used **Swagger**!
  Shroomish's Attack rose sharply!
  Shroomish became confused!

  Shroomish is confused!
Shroomish used **Power-Up Punch**!
`);
	});
});
