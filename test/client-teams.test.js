const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {describe, it} = require('node:test');
const vm = require('node:vm');

const historyChanges = [];
const context = vm.createContext({
	Config: {routes: {}, defaultserver: {}},
	preact: require('preact'),
	navigator: {userAgent: '', platform: '', language: 'en'},
	location: {pathname: '/'},
	history: {
		replaceState(state, title, url) { historyChanges.push(['replace', url]); },
		pushState(state, title, url) { historyChanges.push(['push', url]); },
	},
	document: {
		location: {}, querySelector() {}, getElementById() {},
		documentElement: {clientWidth: 900, clientHeight: 700},
	},
	addEventListener() {},
});
context.window = context;
for (const file of [
	'battle-dex', 'client-core', 'client-main', 'panels', 'battle-team-editor', 'panel-teambuilder-team', 'panel-mainmenu',
]) {
	const filename = path.resolve(__dirname, `../play.pokemonshowdown.com/js/${file}.js`);
	vm.runInContext(fs.readFileSync(filename, 'utf8'), context, {filename});
}

describe('Teambuilder URL keys', () => {
	it('keeps word boundaries and normalizes letters and digits', () => {
		const teams = new context.PSTeams();
		assert.equal(teams.getUrlKey('Untitled 1062'), 'untitled-1062');
		assert.equal(teams.getUrlKey('!!Pokémon /-- ＯＵ ９!'), 'pokemon-ou-9');
		assert.equal(teams.getUrlKey('Poke\u0301mon'), 'pokemon');
		assert.equal(teams.getUrlKey('Æther Straße'), 'aether-strasse');
		assert.equal(teams.getUrlKey('---'), '0');
		assert.equal(teams.getUrlKey('a'.repeat(39) + ' b'), 'a'.repeat(39));
	});

	it('encodes each remaining Unicode code point as two base-36 digits', () => {
		const teams = new context.PSTeams();
		assert.equal(teams.getUrlKey('雨'), 't4');
		assert.equal(teams.getUrlKey('晴'), '8k');
		assert.equal(teams.getUrlKey('儁🔥'), '01zp');
		assert.equal(teams.getUrlKey('が'), 'jg');
	});

	it('distinguishes numbered names from duplicate suffixes', () => {
		const teams = new context.PSTeams();
		teams.unpackAll('gen9]Rain|\ngen9]Rain|\ngen9]Rain 2|\ngen9]Rain -- 2|');
		assert.deepEqual(Array.from(teams.list, team => team.urlKey), ['rain', 'rain--2', 'rain-2', 'rain-2--2']);
		assert.equal(teams.getUrlKey('RAIN'), 'rain--3');
	});

	it('finds similar names by URL before and after a rename', () => {
		const teams = new context.PSTeams();
		teams.unpackAll('gen9]Pokémon!|\ngen9]Pokemon 2|\ngen9]雨|\ngen9]晴|');
		const [original, numbered, rain, sun] = teams.list;
		for (const team of teams.list) assert.equal(teams.getNameConflict(team), undefined);

		rain.name = 'POKEMON';
		assert.equal(teams.getNameConflict(rain), original);
		assert.equal(rain.urlKey, 't4');
		teams.updateUrlKey(rain);
		assert.equal(teams.getNameConflict(original), rain);
		assert.equal(rain.urlKey, 'pokemon--2');
		assert.equal(teams.getNameConflict(rain), original);
		assert.equal(teams.getNameConflict(numbered), undefined);
		assert.equal(teams.getNameConflict(sun), undefined);
	});

	it('finds conflicts across gaps left by deletion and rename', () => {
		const teams = new context.PSTeams();
		teams.unpackAll('gen9]Rain|\ngen9]Rain|\ngen9]Rain|\ngen9]Rain|');
		const [first, second, third, fourth] = teams.list;
		teams.delete(second);
		assert.equal(teams.getNameConflict(first), third);
		assert.equal(teams.byUrlKey['rain--2'], undefined);

		first.name = 'Sun';
		teams.updateUrlKey(first);
		assert.equal(teams.byUrlKey.rain, undefined);
		assert.equal(teams.byUrlKey['rain--3'], third);
		assert.equal(teams.byUrlKey['rain--4'], fourth);
		assert.equal(teams.getNameConflict(third), fourth);
		assert.equal(teams.getNameConflict(fourth), third);
		teams.delete(fourth);
		assert.equal(teams.getNameConflict(third), undefined);
	});

	it('restores the original URL on undo even when a lower suffix is free', () => {
		const teams = new context.PSTeams();
		teams.unpackAll('gen9]Rain|\ngen9]Rain|\ngen9]Rain|');
		const [first, second, third] = teams.list;
		teams.delete(third);
		second.name = 'Sun';
		teams.updateUrlKey(second);
		teams.undelete();
		assert.equal(third.urlKey, 'rain--3');
		assert.equal(teams.getNameConflict(first), third);
	});

	it('keeps the local key when restoring a team whose URL is taken', () => {
		const teams = new context.PSTeams();
		teams.unpackAll('42[gen9ou]Rain|');
		const [original] = teams.list;
		const key = original.key;
		teams.delete(original);
		assert.equal(teams.byKey[key], undefined);
		assert.equal(teams.byUrlKey.rain, undefined);
		const replacement = teams.unpackLine('gen9]Rain|');
		teams.unshift(replacement);
		teams.undelete();
		assert.equal(original.key, key);
		assert.notEqual(replacement.key, key);
		assert.equal(teams.byKey[key], original);
		assert.equal(teams.byUrlKey.rain, replacement);
		assert.equal(teams.byUrlKey['rain--2'], original);
		assert.equal(teams.packAll([original]), '42[gen9ou]Rain|');
	});

	it('preserves existing keys on merge and discards both indexes on replacement', () => {
		const teams = new context.PSTeams();
		teams.unpackAll('gen9]Rain|');
		const [original] = teams.list;
		teams.unpackAll('gen9ou]Rain|', 'merge');
		const [incoming] = teams.list;
		assert.equal(teams.byKey[original.key], original);
		assert.equal(teams.byUrlKey.rain, original);
		assert.equal(teams.byUrlKey['rain--2'], incoming);

		teams.unpackAll('gen9]Rain|');
		assert.equal(teams.byKey[original.key], undefined);
		assert.equal(teams.byKey[incoming.key], undefined);
		assert.equal(teams.byUrlKey.rain, teams.list[0]);
		assert.equal(teams.byUrlKey['rain--2'], undefined);
	});

	it('pastes copies in clipboard order with independent keys and preserves keys on move', () => {
		const {PS, TeamEditorState} = context;
		PS.teams.unpackAll('gen9]Rain|\ngen9]Sun|');
		const [rain, sun] = PS.teams.list;
		const entries = {
			[sun.key]: {team: sun, sets: {}, entire: true},
			[rain.key]: {team: rain, sets: {}, entire: true},
		};
		TeamEditorState.clipboard = {teams: entries};
		const copies = TeamEditorState.pasteTeam(0);
		assert.deepEqual(Array.from(copies, team => team.urlKey), ['sun-copy', 'rain-copy']);
		assert.equal(new Set(PS.teams.list.map(team => team.key)).size, 4);
		const key = sun.key;
		TeamEditorState.clipboard = {teams: entries};
		TeamEditorState.pasteTeam(0, true);
		assert.equal(PS.teams.list[0], sun);
		assert.equal(PS.teams.byKey[key], sun);
		assert.equal(PS.teams.byUrlKey.sun, sun);
	});

	it('leaves an open duplicate alone when other teams are renamed or deleted', () => {
		const {PS} = context;
		PS.teams.unpackAll('gen9]Snow|\ngen9]Snow|\ngen9]Snow|');
		const [first, second, third] = PS.teams.list;
		PS.join('team-snow');
		const original = PS.rooms['team-snow'];
		PS.join('team-snow--3');
		const duplicate = PS.rooms['team-snow--3'];
		historyChanges.length = 0;

		first.name = 'Hail';
		original.updateUrlKey();
		assert.equal(PS.rooms['team-hail'], original);
		assert.equal(original.getTeam(), first);
		PS.teams.delete(second);
		assert.equal(PS.rooms['team-snow'], undefined);
		assert.equal(PS.rooms['team-snow--3'], duplicate);
		assert.equal(duplicate.getTeam(), third);
		assert.equal(PS.room, duplicate);
		assert.deepEqual(historyChanges, []);
	});

	it('renames the open room in place and keeps the team selected and on the clipboard', () => {
		const {PS, TeamEditorState, TeamDropdown} = context;
		PS.teams.unpackAll('gen9ou]Rain|\ngen9ou]Sun|');
		const [team, other] = PS.teams.list;
		const key = team.key;
		const picker = new TeamDropdown({format: 'gen9ou'});
		assert.equal(picker.render().props.value, key);
		PS.join('team-rain');
		const room = PS.rooms['team-rain'];
		const panelKey = room.panelKey;
		TeamEditorState.clipboard = {teams: {[key]: {team, sets: {}, entire: true}}};
		historyChanges.length = 0;

		team.name = 'Sun';
		room.save();
		assert.equal(room.id, 'team-rain');
		room.updateUrlKey();
		assert.equal(PS.rooms['team-sun--2'], room);
		assert.equal(PS.rooms['team-rain'], undefined);
		assert.equal(room.panelKey, panelKey);
		assert.equal(room.getTeam(), team);
		assert.equal(team.key, key);
		assert.equal(PS.teams.byKey[key], team);
		assert.equal(PS.teams.byUrlKey.sun, other);
		assert.equal(PS.teams.byUrlKey.rain, undefined);
		assert.equal(picker.render().props.value, key);
		assert.equal(TeamEditorState.clipboard.teams[key].team, team);

		team.name = 'SUN!';
		room.updateUrlKey();
		assert.equal(team.urlKey, 'sun--2');
		assert.deepEqual(historyChanges, [['replace', '/team-sun--2']]);
	});

	it('replaces the URL when focus switches between the teambuilder and a visible chat', () => {
		const {PS} = context;
		context.document.documentElement.clientWidth = 1600;
		PS.join('teambuilder');
		PS.join('lobby', {location: 'right'});
		assert.equal(PS.router.panelState, 'teambuilder..lobby');
		historyChanges.length = 0;

		PS.focusRoom('teambuilder');
		PS.focusRoom('lobby');
		PS.update();
		assert.deepEqual(historyChanges, [['replace', '/teambuilder'], ['replace', '/lobby']]);
	});
});
