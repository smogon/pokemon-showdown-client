const assert = require('node:assert/strict');
const {describe, it} = require('node:test');
const fs = require('node:fs');
const vm = require('node:vm');
const {createClientContext} = require('../client-context');
const {context: c} = createClientContext([
	'battle-text-parser', 'battle-scene-stub', 'battle', 'battle-tooltips', 'panel-chat', 'panel-battle',
]);
for (const [file, key] of [['pokedex', 'BattlePokedex'], ['moves', 'BattleMovedex'], ['items', 'BattleItems'],
	['abilities', 'BattleAbilities'], ['teambuilder-tables', 'BattleTeambuilderTable']]) {
	c[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
c.$ = {easing: {}};
vm.runInContext(fs.readFileSync('play.pokemonshowdown.com/js/battle-animations.js', 'utf8'), c);
c.BattleText = {en: require('../../play.pokemonshowdown.com/data/text/en').BattleText};
c.BattleLog = {escapeHTML: value => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')};

function fixture() {
	const battle = new c.Battle({debug: true, log: [
		'|gen|9', '|tier|[Gen 9] Bad n Boosted', '|rule|Bad n Boosted Mod: stats', '|start',
		'|switch|p1a: Corviknight|Corviknight, L100|400/400',
		'|switch|p2a: Charizard|Charizard, L100|300/300', '|turn|1',
	]});
	const entries = new Map();
	const writes = [];
	const scene = Object.assign(new c.BattleSceneStub(), {
		battle, tooltips: new c.BattleTooltips(battle), dataPreviews: [], dataPreviewGeneration: 0, dataPreviewLoading: false,
		updateDataPreview: c.BattleScene.prototype.updateDataPreview,
		showDataPreview: c.BattleScene.prototype.showDataPreview,
		log: {
			add() {}, innerElem: {querySelector: selector => entries.get(selector.slice('.uhtml-'.length))},
			changeUhtml(key, html, forceAdd) { entries.set(key, html); writes.push({key, html, forceAdd}); },
		},
	});
	battle.scene = scene;
	return {battle, scene, entries, writes};
}

describe('Local battle data preview', () => {
	it('is opt-in, deduplicates cards, and replaces the same card when a forme changes', () => {
		const {battle, scene, entries, writes} = fixture();
		assert.equal(battle.dataPreview, false);
		scene.updateDataPreview();
		assert.equal(writes.length, 0);
		battle.setDataPreview(true);
		assert.equal(entries.size, 2);
		assert([...entries.values()].some(html => html.includes('<br />134</span>')), [...entries.values()].join('\n'));
		for (const html of entries.values()) {
			assert(!html.includes('>Mod</span>'));
			assert(/class="col numcol">[^<]+<\/span>/.test(html));
		}
		scene.updateDataPreview();
		assert.equal(writes.length, 2);
		battle.run('|-formechange|p2a: Charizard|Charizard-Mega-Y');
		assert.equal(entries.size, 2);
		assert(writes.at(-1).html.includes('Charizard-Mega-Y'));
		assert.equal(writes.at(-1).forceAdd, false);
		battle.setDataPreview(false);
		const count = writes.length;
		battle.run('|-formechange|p2a: Charizard|Charizard');
		assert.equal(writes.length, count);
	});

	it('keeps temporary boosts, status, Tera and Transform out of the format card', () => {
		const {battle, scene, entries, writes} = fixture();
		battle.setDataPreview(true);
		const original = [...entries.values()][0];
		const pokemon = battle.p1.active[0];
		pokemon.boosts.spe = 6;
		pokemon.status = 'par';
		pokemon.terastallized = 'Fire';
		pokemon.volatiles.typechange = ['typechange', 'Water'];
		pokemon.volatiles.transform = ['transform', battle.p2.active[0]];
		scene.updateDataPreview(pokemon);
		assert.equal([...entries.values()][0], original);
		assert.equal(writes.length, 2);
	});

	it('updates a mixed Mega in place without applying a revealed stone before Mega Evolution', () => {
		const {battle, scene, entries} = fixture();
		battle.format = c.Dex.formats.get('gen9mixandmega');
		battle.rules = {};
		const pokemon = battle.p1.active[0];
		pokemon.item = 'Absolite Z';
		battle.setDataPreview(true);
		const original = entries.get('datapreview1');
		assert(original.includes('<br />67</span>'));
		battle.run('|-mega|p1a: Corviknight|Corviknight|Absolite Z');
		assert.equal(entries.size, 2);
		assert(entries.get('datapreview1').includes('<br />143</span>'));
		assert.notEqual(entries.get('datapreview1'), original);
		scene.updateDataPreview(pokemon);
		assert.equal(entries.size, 2);
	});

	it('replaces one manual lookup, supports team and named Pokémon, and leaves the toggle off', () => {
		const {battle, scene, entries} = fixture();
		assert.equal(scene.showDataPreview('team'), undefined);
		assert.equal(entries.size, 1);
		assert(entries.get('commanddatapreview').includes('Corviknight'));
		assert(entries.get('commanddatapreview').includes('Charizard'));
		assert.equal(scene.showDataPreview('Pikachu'), undefined);
		assert.equal(entries.size, 1);
		assert(entries.get('commanddatapreview').includes('Pikachu'));
		assert(!entries.get('commanddatapreview').includes('Corviknight'));
		assert(scene.showDataPreview('<not a pokemon>'));
		assert.equal(battle.dataPreview, false);
	});

	it('shares metadata loading and keeps only the latest pending command', async () => {
		const {battle, scene, entries} = fixture();
		const table = c.BattleTeambuilderTable;
		const load = c.Dex.loadTeambuilderData;
		let resolve, calls = 0;
		const pending = new Promise(done => { resolve = done; });
		c.BattleTeambuilderTable = undefined;
		c.Dex.loadTeambuilderData = () => { calls++; return pending; };
		try {
			battle.setDataPreview(true);
			scene.updateDataPreview();
			assert.equal(calls, 1);
			assert.equal(entries.size, 0);
			scene.showDataPreview('Corviknight');
			scene.showDataPreview('Pikachu');
			c.BattleTeambuilderTable = table;
			resolve();
			await pending;
			await Promise.resolve();
			assert.equal(entries.size, 3);
			assert(entries.get('commanddatapreview').includes('Pikachu'));
			assert(!entries.get('commanddatapreview').includes('Corviknight'));
		} finally {
			c.BattleTeambuilderTable = table;
			c.Dex.loadTeambuilderData = load;
		}
	});

	it('handles both command aliases locally in the new client', () => {
		const sent = [], targets = [];
		c.PS.send = text => sent.push(text);
		c.PS.join('battle-preview', {connectMode: null});
		const room = c.PS.rooms['battle-preview'];
		room.battle = fixture().battle;
		room.battle.scene.showDataPreview = target => { targets.push(target); };
		room.send('/dp team');
		room.send('/datapreview Pikachu');
		assert.deepEqual(targets, ['team', 'Pikachu']);
		assert.deepEqual(sent, []);
	});
});
