const assert = require('assert').strict;
const fs = require('fs');
const path = require('path');
const {describe, it} = require('node:test');
const vm = require('vm');

const context = vm.createContext({
	BattlePokedex: {golemalola: {name: 'Golem-Alola', exists: true}},
	BattleMovedex: {
		stoneedge: {exists: true}, wildcharge: {exists: true}, earthquake: {exists: true}, firepunch: {exists: true},
	},
});
context.window = context;
for (const filename of ['battle-dex.js', 'battle-teams.js']) {
	const file = path.resolve(__dirname, '../play.pokemonshowdown.com/js', filename);
	vm.runInContext(fs.readFileSync(file, 'utf8'), context, {filename: file});
}
const {Teams} = context;

const exportable = [
	'Golem-Alola @ Choice Scarf', 'Ability: Magnet Pull', 'EVs: 252 Atk / 4 SpD / 252 Spe',
	'Jolly Nature', 'IVs: 0 SpA', '- Stone Edge', '- Wild Charge', '- Earthquake', '- Fire Punch',
].join('\n');

describe('Teams.formatPastedSet', () => {
	it('restores move prefixes lost when copying a set from a rendered list', () => {
		const pasted = exportable.replace('Golem-Alola', '(Golem-Alola)').replace(/^- /gm, '');
		const formatted = Teams.formatPastedSet(pasted);
		assert.equal(formatted, exportable);
		assert.deepEqual(Array.from(Teams.import(formatted)[0].moves), [
			'Stone Edge', 'Wild Charge', 'Earthquake', 'Fire Punch',
		]);
	});

	it('cleans up a numbered Markdown set with mixed move prefixes and CRLF', () => {
		const pasted = exportable.replace('Golem-Alola @ Choice Scarf', '1. (Golem-Alola) @ Choice Scarf\\')
			.replace(/^- Wild Charge/m, '• Wild Charge')
			.replace(/\n/g, '\r\n   ');
		assert.equal(Teams.formatPastedSet(pasted), exportable);
	});

	it('preserves standard exports, pasted fragments, and unrecognized lines', () => {
		assert.equal(Teams.formatPastedSet(exportable), exportable);
		assert.equal(Teams.formatPastedSet('Stone Edge\nWild Charge'), 'Stone Edge\nWild Charge');
		const unknown = `${exportable}\nCustom note`;
		assert.equal(Teams.formatPastedSet(unknown), unknown);
	});
});
