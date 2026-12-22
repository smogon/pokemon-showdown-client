const assert = require('node:assert/strict');
const {it} = require('node:test');
const {createClientContext} = require('./client-context');

function createBattleClient() {
	const {context} = createClientContext([
		'battle-text-parser', 'battle-scene-stub', 'battle', 'battle-log',
		'panel-chat', 'panel-battle', 'panel-page', 'client-connection',
	]);
	const sent = [];
	context.PS.send = message => sent.push(message);
	context.PS.connection.socket.onopen();
	const startup = sent.splice(0);
	return {PS: context.PS, Battle: context.Battle, startup, sent};
}

function deferBattlePanel(PS) {
	const panel = PS.roomTypes.battle;
	delete PS.roomTypes.battle;
	PS.routes['battle-*'] = '*';
	return () => PS.addRoomType(panel);
}

it('preserves an explicit client-only replay while resolving battle placeholders', () => {
	const {PS, sent} = createBattleClient();
	const loadPanel = deferBattlePanel(PS);
	PS.join('battle-replay', {connectMode: null});
	PS.join('battle-gen9ou-123');
	assert.equal(PS.rooms['battle-replay'].connectMode, null);
	assert.equal(PS.rooms['battle-gen9ou-123'].connectMode, undefined);
	assert.deepEqual(sent, []);

	loadPanel();
	assert.equal(PS.rooms['battle-replay'].connectMode, null);
	assert.equal(PS.rooms['battle-gen9ou-123'].connectMode, 'pending-init');
	assert.deepEqual(sent, ['/join battle-gen9ou-123']);
});

it('sends /join only for server rooms', () => {
	const {PS, sent} = createBattleClient();
	PS.join('dm-alice');
	PS.join('view-ladderhelp');
	PS.join('battle-replay', {connectMode: null});
	PS.join('lobby');
	PS.join('view-test');
	assert.deepEqual(sent, ['/join lobby', '/join view-test']);
	assert.equal(PS.rooms.lobby.connectMode, 'pending-init');
	assert.equal(PS.rooms['view-test'].connectMode, 'pending-init');
	assert.equal(PS.rooms['view-ladderhelp'].connectMode, null);
});

it('keeps the room title for server HTML rooms without a page name', () => {
	const {PS} = createBattleClient();
	PS.receive('>ladderhelp\n|init|html');
	const room = PS.rooms.ladderhelp;
	assert.equal(room.title, 'ladderhelp');
	assert.equal(room.connectMode, 'normal');
});

it('calls handleReconnect during subsequent initializations only', () => {
	const {PS} = createBattleClient();
	PS.join('testroom');
	const room = PS.rooms.testroom;
	const reconnects = [];
	room.handleReconnect = () => {
		reconnects.push([room.connected, room.connectMode]);
		return true;
	};
	PS.receive('>testroom\n|init|chat');
	assert.deepEqual(reconnects, []);
	PS.receive('>testroom\n|init|chat');
	assert.deepEqual(reconnects, [['init', 'normal']]);
	assert.equal(room.connected, true);
});

it('replaces the battle log when reconnecting requires login', () => {
	const {PS, Battle, sent} = createBattleClient();
	const id = 'battle-gen9doublesou-123';
	const init = [
		`>${id}`, '|init|battle', '|gametype|doubles', '|gen|9', '|start', '|turn|1',
		'|-fieldstart|move: Trick Room', '|upkeep', '|turn|2',
	].join('\n');
	PS.receive(init);
	const room = PS.rooms[id];
	const battle = new Battle({debug: true});
	room.battle = battle;
	room.receiveBatch([]);
	assert.equal(battle.pseudoWeather[0][1], 4);

	PS.connection.socket.onclose();
	assert.equal(room.connected, false);
	assert.equal(room.connectMode, 'normal');
	room.send('/reconnect');
	PS.connection.socket.onopen();
	PS.receive(`>${id}\n|noinit|namerequired|Please log in`);
	assert.equal(room.connected, 'pending-login');
	assert.equal(room.connectMode, 'normal');
	PS.user.setName(' Alice', true, '1');
	assert.equal(room.connected, 'pending');
	assert.deepEqual(sent, ['/autojoin ', `/join ${id}`, `/join ${id}`]);

	PS.receive(`${init}\n|upkeep\n|turn|3`);
	assert.equal(battle.pseudoWeather.length, 1);
	assert.equal(battle.pseudoWeather[0][1], 3);
	assert.equal(battle.stepQueue.filter(line => line === '|start').length, 1);
	assert.equal(room.connectMode, 'normal');
	assert.equal(room.connected, true);

	PS.receive(`${init}\n|upkeep\n|turn|3`);
	assert.equal(battle.pseudoWeather.length, 1);
	assert.equal(battle.pseudoWeather[0][1], 3);

	PS.receive(`>${id}\n|-fieldend|move: Trick Room`);
	assert.equal(battle.pseudoWeather.length, 0);
});

it('keeps a first join waiting for login across a disconnect', () => {
	const {PS, sent} = createBattleClient();
	const id = 'battle-gen9ou-123';
	PS.join(id);
	const room = PS.rooms[id];
	PS.receive(`>${id}\n|noinit|namerequired|Please log in`);
	PS.connection.socket.onclose();
	room.send('/reconnect');
	PS.connection.socket.onopen();
	assert.equal(room.connected, 'pending-login');
	assert.equal(room.connectMode, 'pending-init');
	room.connect();
	assert.equal(room.connected, 'pending-login');
	assert.deepEqual(sent, [`/join ${id}`, '/autojoin ']);
	PS.user.setName(' Alice', true, '1');
	room.connect();
	assert.equal(room.connected, 'pending');
	assert.deepEqual(sent, [`/join ${id}`, '/autojoin ', `/join ${id}`]);
	PS.receive(`>${id}\n|init|battle`);
	assert.equal(room.connected, true);
	assert.equal(room.connectMode, 'normal');
});

it('distinguishes a failed first join from losing access to an initialized room', () => {
	const {PS} = createBattleClient();
	PS.join('testroom');
	const room = PS.rooms.testroom;
	PS.receive('>testroom\n|noinit|joinfailed|Restricted');
	assert.equal(room.connectMode, 'not-found');

	PS.receive('>testroom\n|init|chat');
	assert.equal(room.connectMode, 'normal');
	assert.equal(room.connected, true);
	PS.prefs.autojoin = {[PS.server.id]: 'testroom'};
	PS.connection.socket.onclose();
	room.send('/reconnect');
	PS.connection.socket.onopen();
	PS.receive('>testroom\n|noinit|joinfailed|Restricted');
	assert.equal(room.connectMode, 'deleted');
	PS.receive('>testroom\n|noinit|nonexistent|Room gone');
	assert.equal(room.connectMode, 'deleted');
});

for (const delayed of [false, true]) {
	it(`checks for a replay once when a battle is missing (${delayed ? 'placeholder' : 'loaded'})`, () => {
		const {PS, Battle, sent} = createBattleClient();
		const loadPanel = delayed && deferBattlePanel(PS);
		const id = 'battle-gen9ou-123';
		const missing = `>${id}\n|noinit|nonexistent|Room gone`;
		PS.receive(missing);
		if (loadPanel) loadPanel();
		const room = PS.rooms[id];
		let lookups = 0;
		room.loadReplay = () => lookups++;
		room.battle = new Battle({debug: true});
		room.receiveBatch([]);
		PS.receive(missing);
		assert.equal(room.connectMode, 'not-found');
		assert.equal(lookups, 1);
		assert.deepEqual(sent, []);
	});
}

it('shows join failures on server pages and ignores them for local rooms', () => {
	const {PS} = createBattleClient();
	PS.join('view-test');
	const room = PS.rooms['view-test'];
	const panel = new PS.roomTypes.html({room});
	room.subscribe(args => { if (args) panel.receiveLine(args); });
	PS.receive('>view-test\n|noinit|joinfailed|Access denied');
	assert.equal(room.connectMode, 'not-found');
	assert.equal(room.htmlData, 'Access denied');
	assert.equal(room.loading, false);

	PS.join('dm-alice');
	PS.receive('>dm-alice\n|noinit|nonexistent|Room gone');
	assert.equal(PS.rooms['dm-alice'].connectMode, null);
});

it('reuses prepared rooms and picks up new autojoin preferences on connect', () => {
	const {PS, sent} = createBattleClient();
	PS.server.id = 'showdown';
	PS.prefs.autojoin = 'Test Room';
	PS.setupAutojoinRooms();
	const room = PS.rooms.testroom;
	assert.equal(room.connected, 'pending');
	assert.deepEqual(sent, []);

	PS.prefs.autojoin = {showdown: 'Test Room,groupchat-test'};
	PS.prefs.doAutojoin();
	assert.equal(PS.rooms.testroom, room);
	assert.equal(PS.rooms['groupchat-test'].connectMode, 'pending-init');
	assert.deepEqual(sent, ['/autojoin Test Room,groupchat-test']);
});

it('requests server defaults on connect and reconnect without saved rooms', () => {
	const {PS, startup, sent} = createBattleClient();
	assert.deepEqual(startup, ['/autojoin ']);
	PS.connection.socket.onclose();
	PS.connection.reconnect();
	PS.connection.socket.onopen();
	assert.deepEqual(sent, ['/autojoin ']);
});

it('sends an empty autojoin list for server defaults', () => {
	const {PS, sent} = createBattleClient();
	PS.prefs.autojoin = {[PS.server.id]: ''};
	PS.prefs.doAutojoin();
	assert.deepEqual(sent, ['/autojoin ']);
});

it('sends /leave for an existing room with a pending /autojoin', () => {
	const {PS, sent} = createBattleClient();
	PS.receive('>testroom\n|init|chat');
	PS.prefs.autojoin = {[PS.server.id]: 'testroom'};
	PS.connection.socket.onclose();
	PS.rooms.testroom.send('/reconnect');
	PS.connection.socket.onopen();
	assert.equal(PS.rooms.testroom.connected, 'pending');
	assert.equal(PS.rooms.testroom.connectMode, 'normal');
	PS.leave('testroom');
	assert.deepEqual(sent, ['/autojoin testroom', '/noreply /leave testroom']);
});

it('skips /leave when the join is waiting for login', () => {
	const {PS, sent} = createBattleClient();
	const id = 'battle-gen9ou-123';
	PS.join(id);
	PS.receive(`>${id}\n|noinit|namerequired|Please log in`);
	PS.leave(id);
	PS.user.setName(' Alice', true, '1');
	assert.deepEqual(sent, [`/join ${id}`]);
});

for (const [type, id] of [['chat', 'testroom'], ['battle', 'battle-gen9ou-123']]) {
	it(`keeps a ${type} room closed after a late init followed by deinit`, () => {
		const {PS, sent} = createBattleClient();
		PS.join(id);
		PS.leave(id);
		assert.equal(PS.rooms[id], undefined);
		assert.deepEqual(sent, [`/join ${id}`, `/noreply /leave ${id}`]);

		PS.receive(`>${id}\n|init|${type}`);
		PS.receive(`>${id}\n|deinit`);
		assert.equal(PS.rooms[id], undefined);
		assert.equal(sent.length, 2);
	});
}
