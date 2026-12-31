const assert = require('node:assert/strict');
const {describe, it} = require('node:test');
const {createClientContext} = require('../client-context');
const {Dex: ServerDex} = require('../../caches/pokemon-showdown/dist/sim/dex');

const {context} = createClientContext(['battle-dex-search', 'battle-team-editor']);
for (const [file, key] of [
	['pokedex', 'BattlePokedex'], ['aliases', 'BattleAliases'], ['moves', 'BattleMovedex'], ['items', 'BattleItems'],
	['abilities', 'BattleAbilities'], ['typechart', 'BattleTypeChart'], ['teambuilder-tables', 'BattleTeambuilderTable'],
]) {
	context[key] = require(`../../play.pokemonshowdown.com/data/${file}`)[key];
}
Object.assign(context, require('../../play.pokemonshowdown.com/data/search-index'));
const {Dex, DexSearch} = context;
const plain = value => JSON.parse(JSON.stringify(value));
const searchIncenses = ids => ids.some(id => id.endsWith('incense'));

describe('OM teambuilder types', () => {
	it('matches Mix and Mega type changes from the simulator', () => {
		for (const prefix of ['gen9', 'gen9champions', 'gen9nationaldex', 'gen9championsnationaldex']) {
			const format = `${prefix}mixandmega`;
			const server = ServerDex.mod(prefix.includes('champions') ? 'championsmixandmega' : 'gen9mixandmega');
			const battle = {
				ruleTable: new Set(prefix.includes('nationaldex') ? ['natdexmod'] : []),
				clampIntRange: (n, min, max) => Math.max(min, Math.min(max, Math.floor(n))),
			};
			const actions = {dex: server, battle, ...server.data.Scripts.actions};
			const client = Dex.forFormat(format);
			for (const item of server.items.all()) {
				const donor = Dex.getMixAndMegaForme(client, client.items.get(item.id));
				if (!donor) continue;
				const forme = donor.forme.name;
				for (const name of ['Dragonite', 'Corviknight', 'Garchomp', 'Blissey', 'Dondozo', 'Charizard', server.species.get(forme).baseSpecies]) {
					const species = client.species.get(name);
					const before = plain(species.types);
					const expected = actions.getMixedSpecies(name, forme);
					assert.deepEqual(plain(Dex.getTeambuilderTypes(species, format, {item: item.name})), expected.types, `${format}: ${name} @ ${item.name}`);
					const preview = Dex.getMixAndMegaSpecies(species, format, item.name);
					assert.deepEqual(plain(preview.baseStats), expected.baseStats, `${format}: ${name} @ ${item.name} stats`);
					assert.deepEqual(preview.abilities['0'], expected.abilities['0'], `${format}: ${name} @ ${item.name} ability`);
					assert.deepEqual(plain(species.types), before);
				}
			}
		}
	});


	it('finds every server MnM transformation item by name and prefix in both pickers', () => {
		for (const prefix of ['gen9', 'gen9champions', 'gen9nationaldex', 'gen9championsnationaldex']) {
			const format = `${prefix}mixandmega`;
			const server = ServerDex.mod(prefix.includes('champions') ? 'championsmixandmega' : 'gen9mixandmega');
			// Derive the expected inventory from server transformation data, not
			// the client resolver being tested. Ordinary species-specific items do not transform.
			const items = server.items.all().filter(item => item.num >= 0 && item.gen <= 9 && !item.zMove && !item.zMoveType &&
				(item.megaStone || item.onDrive || item.onPlate || item.onMemory || item.forcedForme ||
					['redorb', 'blueorb'].includes(item.id) || item.itemUser?.some(name => {
						const species = server.species.get(name);
						return species.exists && species.baseSpecies !== species.name &&
							(species.battleOnly || species.requiredItem === item.name || species.requiredItems?.includes(item.name));
					})));
			const search = new DexSearch('pokemon', format, {species: 'Dragonite', moves: []});
			assert.deepEqual([...search.typedSearch.getMnmStones()].sort(), items.map(item => item.id).sort());
			const itemSearch = new DexSearch('item', format, {species: 'Dragonite', moves: []});
			for (const item of items) {
				for (let length = 3; length <= item.id.length; length++) {
					const query = item.id.slice(0, length);
					search.find(query);
					assert(search.results.some(row => row[0] === 'stone' && row[1] === item.id), `${format}/${query}/${item.id}`);
				}
				for (const query of [item.name, 'stone ' + item.name, 'stones' + item.id, 'mega ' + item.name, 'mnm ' + item.name]) {
					search.find(query);
					assert(search.results.some(row => row[0] === 'stone' && row[1] === item.id), `${format}/${query}`);
					assert(search.exactMatch, `${format}/${query}: exact match`);
				}
				itemSearch.find(item.name);
				assert(itemSearch.results.some(row => row[0] === 'item' && row[1] === item.id), `${format}/item/${item.name}`);
			}
		}
	});

	it('uses only the first two Camomons moves and updates when they change', () => {
		for (const format of ['gen9camomons', 'gen9championscamomons', 'gen9nationaldexcamomons']) {
			const species = Dex.forFormat(format).species.get('Dragonite');
			const set = {species: 'Dragonite', moves: ['Extreme Speed', 'Earthquake', 'Ice Beam']};
			assert.deepEqual(plain(Dex.getTeambuilderTypes(species, format, set)), ['Normal', 'Ground']);
			set.moves[0] = 'Roost';
			assert.deepEqual(plain(Dex.getTeambuilderTypes(species, format, set)), ['Flying', 'Ground']);
			set.moves[1] = 'Hurricane';
			assert.deepEqual(plain(Dex.getTeambuilderTypes(species, format, set)), ['Flying']);
			set.moves = [];
			assert.deepEqual(plain(Dex.getTeambuilderTypes(species, format, set)), []);
			assert.deepEqual(plain(species.types), ['Dragon', 'Flying']);
		}
	});

	it('shares preview typing with type, weakness, and negation filters', () => {
		const set = {species: 'Dragonite', item: 'Altarianite', moves: ['Extreme Speed', 'Earthquake']};
		for (const format of ['gen9mixandmega', 'gen9championsmixandmega', 'gen9camomons']) {
			const search = new DexSearch('pokemon', format, set);
			const row = ['pokemon', 'dragonite'];
			const type = format.endsWith('camomons') ? 'Dragon' : 'Fairy';
			if (format.endsWith('camomons')) assert.deepEqual(plain(search.getDisplayTypes(Dex.species.get('Dragonite'))), ['Dragon', 'Flying']);
			assert(search.typedSearch.filter(row, [['type', type]]));
			assert(!search.typedSearch.filter(row, [['!type', type]]));
			assert(search.typedSearch.filter(row, [['weak', 'Ice']]));
			assert(!search.typedSearch.filter(row, [['!weak', 'Ice']]));
			if (format.endsWith('mixandmega')) {
				set.item = 'Leftovers';
				assert(!search.typedSearch.filter(row, [['type', 'Fairy']]));
				set.item = 'Altarianite';
			}
		}
	});

	it('offers stone filters only in MnM and applies them without changing the set', () => {
		for (const format of ['gen9mixandmega', 'gen9championsmixandmega']) {
			const set = {species: 'Dragonite', item: 'Leftovers', ability: 'Multiscale', moves: ['Extreme Speed']};
			const search = new DexSearch('pokemon', format, set);
			const dragonite = search.dex.species.get('Dragonite');
			for (const id of ['flameplate', 'firememory', 'dousedrive', 'rustedsword', 'adamantcrystal', 'hearthflamemask']) {
				assert(search.typedSearch.getMnmStones().includes(id), `${format}: missing ${id}`);
			}
			assert(!search.typedSearch.getMnmStones().includes('souldew'));
			assert(!searchIncenses(search.typedSearch.getMnmStones()));
			search.find('altaria');
			assert.equal(search.results[0][1], 'Mix and Mega Filters');
			assert.equal(search.results[1][0], 'stone');
			search.find('stone Altarianite');
			assert.deepEqual(plain(search.results), [['header', 'Mix and Mega Filters'], ['stone', 'altarianite']]);
			search.selectResult();
			assert.deepEqual(plain(search.filters), [['stone', 'altarianite']]);
			assert.equal(search.getFilterName('stone', 'altarianite'), 'Altarianite');
			assert.equal(set.item, 'Leftovers');
			assert.equal(search.getBaseStats(dragonite).atk, 174);
			assert.deepEqual(plain(search.getTypes(dragonite)), ['Dragon', 'Fairy']);
			assert.equal(search.getAbilities(dragonite)['0'], 'Pixilate');
			assert(search.typedSearch.filter(['pokemon', 'dragonite'], [['stone', 'altarianite'], ['ability', 'Pixilate']]));
			search.find('');
			search.sortCol = 'spe';
			search.results = null;
			search.find('');
			const legal = search.results.filter(row => row[0] === 'pokemon' && !search.illegalLabel(row[1]));
			const speeds = legal.map(row => search.getBaseStats(search.dex.species.get(row[1])).spe);
			assert(speeds.every((speed, i) => !i || speed <= speeds[i - 1]));
			search.find('stone Charizardite X');
			search.selectResult();
			assert.deepEqual(plain(search.filters), [['stone', 'charizarditex']]);
			assert.equal(search.getBaseStats(dragonite).atk, 180);
			search.removeFilter();
			assert.equal(search.getBaseStats(dragonite).atk, 134);
			assert.deepEqual(plain(search.getAbilities(dragonite)), plain(dragonite.abilities));
			search.setType('item', format, set);
			search.find('');
			assert.deepEqual(plain(search.results[0]), ['header', 'Mix and Mega Items']);
			assert(search.results.some(row => row[0] === 'item' && row[1] === 'altarianite'));
		}
		const ordinary = new DexSearch('pokemon', 'gen9ou');
		ordinary.find('stone');
		assert(!ordinary.results.some(row => row[0] === 'stone'));
	});


	it('moves all restricted Pokémon to Illegal while a MnM item filter is active, then restores them', () => {
		for (const [format, name] of [['gen9mixandmega', 'Slaking'], ['gen9championsmixandmega', 'Ceruledge']]) {
			const search = new DexSearch('pokemon', format, {species: 'Corviknight', item: 'Salamencite', moves: []});
			const restricted = Dex.getTeambuilderFormatData(format).restrictedSpecies;
			search.find('');
			const original = restricted.map(id => search.illegalLabel(id));
			const fresh = new DexSearch('pokemon', format);
			fresh.filters = [['stone', 'salamencite']];
			fresh.find(name);
			assert.equal(fresh.illegalLabel(context.toID(name)), 'Illegal', `${format}: first text search`);
			assert.equal(search.illegalLabel(context.toID(name)), null, `${format}: no filter`);
			search.find('mnm salamencite');
			search.selectResult();
			search.find('');
			const illegalIndex = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Illegal results');
			assert(illegalIndex >= 0);
			for (const id of restricted) {
				assert.equal(search.illegalLabel(id), 'Illegal', `${format}/${id}`);
				const rowIndex = search.results.findIndex(row => row[0] === 'pokemon' && row[1] === id);
				assert(rowIndex > illegalIndex, `${format}/${id}: illegal section`);
			}
			assert.equal(search.illegalLabel('corviknight'), null);
			search.find(name);
			assert(search.results.some(row => row[0] === 'header' && row[1] === 'Illegal Pokémon'));
			search.toggleSort('spe');
			search.find('');
			assert(restricted.every(id => search.illegalLabel(id) === 'Illegal'));
			search.removeFilter();
			search.find('');
			assert.deepEqual(restricted.map(id => search.illegalLabel(id)), original);
		}
	});


	it('keeps item-locked and temporary formes out of legal MnM stone recipients', () => {
		const impossible = ['Zamazenta-Crowned', 'Zacian-Crowned', 'Terapagos-Terastal', 'Terapagos-Stellar',
			'Palafin-Hero', 'Wishiwashi-School', 'Zygarde-Complete', 'Aegislash-Blade', 'Meloetta-Pirouette',
			'Greninja-Ash', 'Giratina-Origin', 'Dialga-Origin', 'Palkia-Origin', 'Ogerpon-Hearthflame',
			'Silvally-Fire', 'Arceus-Fire', 'Necrozma-Ultra', 'Charizard-Mega-X', 'Groudon-Primal'];
		for (const format of ['gen9mixandmega', 'gen9championsmixandmega',
			'gen9nationaldexmixandmega', 'gen9championsnationaldexmixandmega']) {
			const search = new DexSearch('pokemon', format, {species: 'Corviknight', moves: []});
			search.find('');
			const original = impossible.map(name => search.illegalLabel(context.toID(name)));
			search.find('salamencite');
			search.selectResult();
			search.toggleSort('bst');
			search.find('');
			const illegal = search.results.findIndex(row => row[0] === 'header' && row[1] === 'Illegal results');
			assert(illegal >= 0);
			for (const name of impossible) {
				const id = context.toID(name);
				assert.equal(search.illegalLabel(id), 'Illegal', `${format}/${name}`);
				assert(search.results.findIndex(row => row[0] === 'pokemon' && row[1] === id) > illegal, `${format}/${name}: section`);
			}
			assert.equal(search.illegalLabel('corviknight'), null);
			for (const name of ['Zamazenta-Crowned', 'Terapagos-Stellar', 'Palafin-Hero']) {
				search.find(name);
				assert(search.results.some(row => row[0] === 'header' && row[1] === 'Illegal Pokémon'));
			}
			search.removeFilter();
			search.find('');
			assert.deepEqual(impossible.map(name => search.illegalLabel(context.toID(name))), original);
		}
		const ordinary = new DexSearch('pokemon', 'gen9mixandmega');
		ordinary.filters = [['stone', 'salamencite']];
		ordinary.find('');
		for (const id of ['hoopaunbound', 'landorustherian', 'garchomp', 'dragapult', 'palafin', 'terapagos']) {
			assert.equal(ordinary.illegalLabel(id), null, `${id}: usable starting species`);
		}
	});

	it('applies the active MnM item when selecting a species', () => {
		for (const format of ['gen9mixandmega', 'gen9championsmixandmega']) {
			const search = new DexSearch('pokemon', format);
			search.find('mnm salamencite');
			search.selectResult();
			assert.equal(search.getPokemonFilterItem(), 'Salamencite');
			const set = {species: 'Dragonite', item: 'Leftovers', moves: []};
			const editor = Object.create(context.TeamEditorState.prototype);
			editor.dex = Dex.forFormat(format);
			editor.search = search;
			editor.getDefaultItem = () => undefined;
			editor.getDefaultAbility = () => 'Pressure';
			editor.changeSpecies(set, 'Corviknight');
			assert.equal(set.item, 'Salamencite');
			assert.equal(set.species, 'Corviknight');
			search.removeFilter();
			assert.equal(search.getPokemonFilterItem(), undefined);
			assert.equal(set.item, 'Salamencite');
			search.setType('pokemon', 'gen9ou');
			search.filters = [['stone', 'salamencite']];
			assert.equal(search.getPokemonFilterItem(), undefined);
		}
	});

	it('uses resolved server item bans for each MnM item section', () => {
		for (const format of ['gen9mixandmega', 'gen9championsmixandmega', 'gen9nationaldexmixandmega']) {
			const serverFormat = ServerDex.formats.get(format);
			const rules = ServerDex.formats.getRuleTable(serverFormat);
			const bans = context.BattleTeambuilderTable.mnmBannedItems[format];
			assert(bans.includes('pidgeotite'));
			for (const id of bans) assert(rules.isBanned(`item:${id}`), `${format}: ${id}`);
			const search = new DexSearch('item', format, {species: 'Dragonite', moves: []});
			assert(!searchIncenses(search.typedSearch.getMnmBannedItems()));
			search.find('pidgeotite');
			assert.deepEqual(plain(search.results[0]), ['header', 'Banned Mix and Mega Items']);
			assert.equal(search.illegalLabel('pidgeotite'), 'Banned');
			assert.equal(search.getStonePreview('pidgeotite').abilities['0'], 'No Guard');
		}
	});

	it('leaves ordinary formats and already-transformed species unchanged', () => {
		const species = Dex.species.get('Dragonite');
		assert.deepEqual(plain(Dex.getTeambuilderTypes(species, 'gen9ou', {item: 'Altarianite'})), ['Dragon', 'Flying']);
		assert.deepEqual(plain(Dex.getTeambuilderTypes(species, 'gen9mixandmega', {item: 'Leftovers'})), ['Dragon', 'Flying']);
		const mega = Dex.species.get('Charizard-Mega-X');
		assert.deepEqual(plain(Dex.getTeambuilderTypes(mega, 'gen9mixandmega', {item: 'Altarianite'})), ['Fire', 'Dragon']);
	});
});
