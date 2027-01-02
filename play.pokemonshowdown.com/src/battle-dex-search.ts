/**
 * Search
 *
 * Code for searching for dex information, used by the Dex and
 * Teambuilder.
 *
 * Dependencies: battledata, search-index
 * Optional dependencies: pokedex, moves, items, abilities
 *
 * @author Guangcong Luo <guangcongluo@gmail.com>
 * @license MIT
 */

import { Dex, type ModdedDex, TL, toID, type ID } from "./battle-dex.ts";
import type { PSSearchResults } from "./battle-searchresults.tsx";

export type SearchType = (
	'pokemon' | 'type' | 'tier' | 'move' | 'item' | 'ability' | 'egggroup' | 'category' | 'article' |
	'weak' | 'resists' | 'stone' | 'moveflag' | 'movecoverage' | 'or' | 'into' | 'from' | 'pokefilter'
);

export type SearchRow = (
	[SearchType, ID, number?, number?] | ['sortpokemon' | 'sortmove', ''] | ['header' | 'html', string]
);

type SearchFilter = [string, string];

/** ID, SearchType, index (if alias), offset (if offset alias) */
declare const BattleSearchIndex: [ID, SearchType, number?, number?][];
declare const BattleSearchIndexOffset: any;
declare const BattleTeambuilderTable: any;

interface MovePropertyDefinition {
	name: string;
	aliases: string[];
	flag?: keyof Dex.Move['flags'];
	noNegate?: boolean;
}
const MOVE_PROPERTY_FILTERS: { [id: string]: MovePropertyDefinition } = {
	multihit: { name: "Multihit", aliases: ["multi hit", "multi-hit"] },
	technician: { name: "Technician", aliases: ["tech"] },
	new: { name: "New", aliases: [] },
	sf: { name: "Sheer Force", aliases: [] },
	slicing: { name: "Slicing", aliases: ["slice"], flag: 'slicing' },
	recoil: { name: "Recoil", aliases: [] },
	stab: { name: "STAB", aliases: [] },
	contact: { name: "Contact", aliases: [], flag: 'contact' },
	punch: { name: "Punch", aliases: ["punching"], flag: 'punch' },
	recovery: { name: "Recovery", aliases: ["heal", "healing"], flag: 'heal' },
	crit: { name: "Crit", aliases: ["critical"] },
	dance: { name: "Dance", aliases: ["dancing"], flag: 'dance' },
	priority: { name: "Priority", aliases: ["prio"] },
	sound: { name: "Sound", aliases: [], flag: 'sound' },
	phaze: { name: "Phaze", aliases: ["phazing"] },
	boostsstats: { name: "Boosts Stats", aliases: [] },
	lowersstats: { name: "Lowers Stats", aliases: [] },
	lowerstargetstats: { name: "Lowers Target Stats", aliases: [] },
	bullet: { name: "Bullet", aliases: [], flag: 'bullet' },
	pulse: { name: "Pulse", aliases: [], flag: 'pulse' },
	powder: { name: "Powder", aliases: [], flag: 'powder' },
	bite: { name: "Bite", aliases: ["biting"], flag: 'bite' },
	wind: { name: "Wind", aliases: [], flag: 'wind' },
	removal: { name: "Removal", aliases: [] },
	hazards: { name: "Hazards", aliases: [] },
	pivot: { name: "Pivot", aliases: [] },
	trapping: { name: "Trapping", aliases: ["trap"] },
	selfko: { name: "Self KO", aliases: [] },
	burn: { name: "Burns", aliases: [] },
	paralyze: { name: "Paralyzes", aliases: ["para", "paralysis"] },
	sleep: { name: "Sleeps", aliases: [] },
	poison: { name: "Poisons", aliases: [] },
	freeze: { name: "Freezes", aliases: [] },
	natdex: { name: "National Dex", aliases: [], noNegate: true },
	customgame: { name: "Custom Game", aliases: [], noNegate: true },
	hackmons: { name: "Hackmons", aliases: [], noNegate: true },
	bypass: { name: "Bypasses Substitute", aliases: [], flag: 'bypasssub' },
	spread: { name: "Spread", aliases: ["multi target"] },
};

interface PokemonFilterDefinition {
	name: string;
	aliases: string[];
	crossEvolution?: boolean;
	noNegate?: boolean;
}
const POKEMON_FILTERS: { [id: string]: PokemonFilterDefinition } = {
	mega: { name: "Mega", aliases: ["mega evolution", "mega evolved", "megas"] },
	fe: { name: "Fully Evolved", aliases: [] },
	recovery: { name: "Recovery", aliases: [] },
	pivot: { name: "Pivot", aliases: [] },
	phaze: { name: "Phaze", aliases: ["phazing", "force switch"] },
	priority: { name: "Priority", aliases: [] },
	removal: { name: "Removal", aliases: [] },
	legendary: { name: "Legendary", aliases: [] },
	boxlegend: { name: "Box Legends", aliases: [] },
	mythical: { name: "Mythical", aliases: [] },
	hazards: { name: "Hazards", aliases: [] },
	selfko: { name: "Self KO", aliases: ["self destruct", "suicide"] },
	restricted: { name: "Restricted", aliases: [] },
	banned: { name: "Banned", aliases: [] },
	realbulk: { name: "Real Bulk", aliases: ["totalbulk", "bulk"], noNegate: true },
	stage1: { name: "Stage 1", aliases: ["1", "first stage", "1st stage"], crossEvolution: true, noNegate: true },
	stage2: { name: "Stage 2", aliases: ["2", "second stage", "2nd stage"], crossEvolution: true, noNegate: true },
	stage3: { name: "Stage 3", aliases: ["3", "third stage", "3rd stage"], crossEvolution: true, noNegate: true },
};

const POKEMON_GROUPS: { [id: string]: readonly string[] } = {
	legendary: ('articuno zapdos moltres raikou entei suicune regirock regice registeel latias latios ' +
		'uxie mesprit azelf heatran regigigas cresselia cobalion terrakion virizion tornadus thundurus landorus ' +
		'typenull silvally tapukoko tapulele tapubulu tapufini cosmog cosmoem nihilego buzzwole pheromosa ' +
		'xurkitree celesteela kartana guzzlord poipole naganadel stakataka blacephalon kubfu urshifu regieleki ' +
		'regidrago glastrier spectrier enamorus wochien chienpao tinglu chiyu terapagos').split(' '),
	boxlegend: ('mewtwo lugia hooh kyogre groudon rayquaza dialga palkia giratina reshiram zekrom kyurem ' +
		'xerneas yveltal zygarde solgaleo lunala necrozma zacian zamazenta eternatus calyrex koraidon miraidon').split(' '),
	mythical: ('mew celebi jirachi deoxys phione manaphy darkrai shaymin arceus victini keldeo meloetta ' +
		'genesect diancie hoopa volcanion magearna marshadow zeraora meltan melmetal zarude pecharunt ogerpon ' +
		'okidogi munkidori fezandipiti').split(' '),

};
const POKEMON_UTILITY_MOVES: { [id: string]: string[] } = {
	recovery: ('healorder junglehealing milkdrink moonlight morningsun recover roost shoreup slackoff ' +
		'softboiled strengthsap synthesis wish').split(' '),
	pivot: 'uturn voltswitch flipturn partingshot chillyreception teleport shedtail'.split(' '),
	removal: 'defog rapidspin mortalspin courtchange tidyup'.split(' '),
	hazards: 'stealthrock spikes toxicspikes stickyweb ceaselessedge stoneaxe'.split(' '),
};

function readSearchOr(value: string): SearchFilter[] {
	try {
		const rows = JSON.parse(decodeURIComponent(value));
		const allowed = ['type', 'weak', 'resists', 'move', 'ability', 'tier', 'egggroup',
			'category', 'moveflag', 'movecoverage', 'pokefilter'];
		if (!Array.isArray(rows) || rows.length < 2 || rows.length > 8 || !rows.every(row => {
			if (!Array.isArray(row) || row.length !== 2 ||
				!row.every(part => typeof part === 'string' && part.length <= 180)) return false;
			const type = row[0].replace(/^!/, '');
			if (!allowed.includes(type)) return false;
			if (type === 'moveflag') {
				return !!MOVE_PROPERTY_FILTERS[row[1]] && row[1] !== 'new' && !MOVE_PROPERTY_FILTERS[row[1]].noNegate;
			}
			if (type === 'pokefilter') return !!POKEMON_FILTERS[row[1]] && !POKEMON_FILTERS[row[1]].noNegate;
			return true;
		})) return [];
		return rows;
	} catch {
		return [];
	}
}

const allMoveStats = (n: number) => ({ atk: n, def: n, spa: n, spd: n, spe: n });
const BOOST_OVERRIDES: { [id: string]: { [stat: string]: number } } = {
	acidarmor: { def: 2 }, agility: { spe: 2 }, amnesia: { spd: 2 }, ancientpower: allMoveStats(1),
	aquastep: { spe: 1 }, aromaticmist: { spd: 1 }, aurawheel: { spe: 1 }, autotomize: { spe: 2 },
	barrier: { def: 2 }, bellydrum: { atk: 12 }, bulkup: { atk: 1, def: 1 }, calmmind: { spa: 1, spd: 1 },
	charge: { spd: 1 }, chargebeam: { spa: 1 }, clangoroussoul: allMoveStats(1), clangoroussoulblaze: allMoveStats(1),
	coaching: { atk: 1, def: 1 }, coil: { atk: 1, def: 1, accuracy: 1 }, cosmicpower: { def: 1, spd: 1 },
	cottonguard: { def: 3 }, curse: { atk: 1, def: 1, spe: -1 }, defendorder: { def: 1, spd: 1 },
	defensecurl: { def: 1 }, diamondstorm: { def: 2 }, doubleteam: { evasion: 1 },
	dragondance: { atk: 1, spe: 1 }, esperwing: { spe: 1 }, extremeevoboost: allMoveStats(2),
	fierydance: { spa: 1 }, filletaway: { atk: 2, spa: 2, spe: 2 }, flamecharge: { spe: 1 },
	geargup: { atk: 1, spa: 1 }, geomancy: { spa: 2, spd: 2, spe: 2 }, growth: { atk: 1, spa: 1 },
	harden: { def: 1 }, honeclaws: { atk: 1, accuracy: 1 }, howl: { atk: 1 }, irondefense: { def: 2 },
	magneticflux: { def: 1, spd: 1 }, meditate: { atk: 1 }, metalclaw: { atk: 1 }, meteormash: { atk: 1 },
	minimize: { evasion: 2 }, mysticalpower: { spa: 1 }, nastyplot: { spa: 2 }, noretreat: allMoveStats(1),
	ominouswind: allMoveStats(1), poweruppunch: { atk: 1 }, psyshieldbash: { def: 1 },
	quiverdance: { spa: 1, spd: 1, spe: 1 }, rapidspin: { spe: 1 }, rockpolish: { spe: 2 },
	scaleshot: { def: -1, spe: 1 }, sharpen: { atk: 1 }, shellsmash: { atk: 2, def: -1, spa: 2, spd: -1, spe: 2 },
	shelter: { def: 2 }, shiftgear: { atk: 1, spe: 2 }, silverwind: allMoveStats(1), skullbash: { def: 1 },
	steelwing: { def: 1 }, stuffcheeks: { def: 2 }, swordsdance: { atk: 2 }, tailglow: { spa: 3 },
	takeheart: { spa: 1, spd: 1 }, tidyup: { atk: 1, spe: 1 }, torchsong: { spa: 1 }, trailblaze: { spe: 1 },
	victorydance: { atk: 1, def: 1, spe: 1 }, withdraw: { def: 1 }, workup: { atk: 1, spa: 1 },
	electroshot: { spa: 1 }, meteorbeam: { spa: 1 },
	// self-lowering attacks
	closecombat: { def: -1, spd: -1 }, superpower: { atk: -1, def: -1 }, overheat: { spa: -2 },
	dracometeor: { spa: -2 }, leafstorm: { spa: -2 }, fleurcannon: { spa: -2 }, psychoboost: { spa: -2 },
	makeitrain: { spa: -1 }, vcreate: { def: -1, spd: -1, spe: -1 }, hammerarm: { spe: -1 },
	icehammer: { spe: -1 }, dragonascent: { def: -1, spd: -1 }, hyperspacefury: { def: -1 },
	headlongrush: { def: -1, spd: -1 }, spinout: { spe: -2 }, clangingscales: { def: -1 },
};

// Stat changes on the target
const TARGET_BOOST_OVERRIDES: { [id: string]: { [stat: string]: number } } = {
	// raises the target
	swagger: { atk: 2 }, flatter: { spa: 1 }, decorate: { atk: 2, spa: 2 }, spicyextract: { atk: 2, def: -2 },
	// lowers the target
	growl: { atk: -1 }, leer: { def: -1 }, tailwhip: { def: -1 }, screech: { def: -2 }, charm: { atk: -2 },
	featherdance: { atk: -2 }, sweetscent: { evasion: -2 }, scaryface: { spe: -2 }, stringshot: { spe: -2 },
	cottonspore: { spe: -2 }, babydolleyes: { atk: -1 }, confide: { spa: -1 }, captivate: { spa: -2 },
	eerieimpulse: { spa: -2 }, metalsound: { spd: -2 }, faketears: { spd: -2 }, tickle: { atk: -1, def: -1 },
	nobleroar: { atk: -1, spa: -1 }, partingshot: { atk: -1, spa: -1 }, tearfullook: { atk: -1, spa: -1 },
	venomdrench: { atk: -1, spa: -1, spe: -1 }, strengthsap: { atk: -1 }, memento: { atk: -2, spa: -2 },
	playnice: { atk: -1 }, kinesis: { accuracy: -1 }, sandattack: { accuracy: -1 }, smokescreen: { accuracy: -1 },
	flash: { accuracy: -1 }, tarshot: { spe: -1 }, toxicthread: { spe: -1 }, defog: { evasion: -1 },
};

/**
 * Backend for search UIs.
 */
export class DexSearch {
	query = '';

	/**
	 * Dex for the mod/generation to search.
	 */
	dex: ModdedDex = Dex;

	typedSearch: BattleTypedSearch<SearchType> | null = null;

	results: SearchRow[] | null = null;
	prependResults: SearchRow[] | null = null;
	resultsComponent: PSSearchResults | null = null;
	/**
	 * Not needed to use DexSearch, but useful as state for most UIs that
	 * might want to use arrow keys to navigate results.
	 */
	selection = 0;
	exactMatch = false;
	negatedQuery = false;
	private pendingOr: { value: string, prior?: SearchFilter } | null = null;
	private previewSetKey = '';
	private orCandidates: { [id: string]: SearchRow } = Object.create(null);
	private autocompleteQuery = '';
	team: Dex.PokemonSet[] | null = null;
	teamIndex = -1;
	moveSlot = -1;

	static typeTable = {
		pokemon: 1,
		type: 2,
		tier: 3,
		move: 4,
		item: 5,
		ability: 6,
		egggroup: 7,
		category: 8,
		article: 9,
		weak: 10,
		resists: 11,
		stone: 12,
		moveflag: 13,
		movecoverage: 14,
		or: 15,
		into: 16,
		from: 17,
		pokefilter: 18,
	};
	static typeName = {
		pokemon: 'Pok\u00e9mon',
		type: 'Type',
		tier: 'Tiers',
		move: 'Moves',
		item: 'Items',
		ability: 'Abilities',
		egggroup: 'Egg group',
		category: 'Category',
		article: 'Article',
		weak: 'Weaknesses',
		resists: 'Resistances',
		stone: 'Mix and Mega Items',
		moveflag: 'Move Properties',
		movecoverage: 'Coverage',
		or: 'OR filter',
		into: 'Cross Evolution Filters',
		from: 'Cross Evolution Filters',
		pokefilter: 'Filters',
	};
	static getTypeName(type: SearchType) {
		switch (type) {
		case 'pokemon': return TL`Pokémon`;
		case 'type': return TL`Types`;
		case 'pokefilter': return TL`Filters`;
		case 'move': return TL`Moves`;
		case 'item': return TL`Items`;
		case 'ability': return TL`Abilities`;
		case 'egggroup': return TL`Egg Groups`;
		case 'category': return TL`Categories`;
		case 'tier': return TL`Tiers`;
		case 'article': return TL`Article`;
		case 'weak': return TL`Weaknesses`;
		case 'resists': return TL`Resistances`;
		case 'stone': return TL`Mix and Mega Items`;
		case 'moveflag': return TL`Move Properties`;
		case 'movecoverage': return TL`Coverage (defending typing)`;
		case 'or': return TL`OR filter`;
		case 'into': case 'from': return TL`Cross Evolution Filters`;
		default: return DexSearch.typeName[type];
		}
	}
	static unselectableResultTypes = ['header', 'html', 'sortpokemon', 'sortmove'];
	firstPokemonColumn: 'Tier' | 'Number' = 'Number';
	numAbilityCols: 0 | 1 | 2 = 0;

	/**
	 * Column to sort by. Default is `null`, a smart sort determined by how good
	 * things are according to the base filters, falling back to dex number (for
	 * Pokemon) and name (for everything else).
	 */
	sortCol: string | null = null;
	reverseSort = false;

	/**
	 * Filters for the search result. Does not include the two base filters
	 * (format and species).
	 */
	filters: SearchFilter[] | null = null;

	constructor(searchType: SearchType | '' = '', formatid = '' as ID, species = '' as ID) {
		this.setType(searchType, formatid, species);
	}

	getTypedSearch(searchType: SearchType | '', format = '' as ID, speciesOrSet: ID | Dex.PokemonSet = '' as ID) {
		if (!searchType) return null;
		switch (searchType) {
		case 'pokemon': return new BattlePokemonSearch('pokemon', format, speciesOrSet);
		case 'item': return new BattleItemSearch('item', format, speciesOrSet);
		case 'move': return new BattleMoveSearch('move', format, speciesOrSet);
		case 'ability': return new BattleAbilitySearch('ability', format, speciesOrSet);
		case 'type': return new BattleTypeSearch('type', format, speciesOrSet);
		case 'category': return new BattleCategorySearch('category', format, speciesOrSet);
		}
		return null;
	}

	find(query: string) {
		const rawQuery = query;
		if (!query.includes('|')) {
			this.pendingOr = null;
			this.orCandidates = Object.create(null);
			this.autocompleteQuery = '';
		}
		if (this.typedSearch && Dex.getTeambuilderMods(this.typedSearch.formatid).length) {
			const key = JSON.stringify([this.typedSearch.set, this.team, this.moveSlot]);
			if (key !== this.previewSetKey) {
				this.previewSetKey = key;
				this.results = null;
				this.typedSearch.baseResults = null;
				this.typedSearch.baseIllegalResults = null;
				this.typedSearch.illegalReasons = null;
			}
		}
		if (this.typedSearch) {
			this.typedSearch.team = this.team;
			this.typedSearch.teamIndex = this.teamIndex;
			this.typedSearch.moveSlot = this.moveSlot;
		}
		this.typedSearch?.prepareFilters(this.filters);
		if (this.typedSearch && !this.typedSearch.illegalReasons &&
			(['move', 'ability'].includes(this.typedSearch.searchType) ||
				this.typedSearch.searchType === 'item' &&
				Dex.getTeambuilderMods(this.typedSearch.formatid).includes('fortemons') ||
				this.typedSearch.searchType === 'pokemon')) {
			this.typedSearch.getResults(this.filters, this.sortCol, this.reverseSort);
		}
		if (this.typedSearch) this.typedSearch.activeFilters = this.filters;
		this.negatedQuery = /^\s*!/.test(query) &&
			['pokemon', 'move'].includes(this.typedSearch?.searchType || '');
		query = this.isCoverageQuery(rawQuery) || rawQuery.includes('|') ? rawQuery.trimStart().toLowerCase() :
			(this.negatedQuery ? '!' : '') + toID(query);
		if (this.query === query && this.results) {
			return false;
		}
		this.query = query;
		if (!query) {
			this.results = this.typedSearch?.getResults(this.filters, this.sortCol, this.reverseSort) || [];
			if (!this.filters && !this.sortCol && this.prependResults) {
				this.results = [...this.prependResults, ...this.results];
			}
		} else {
			this.results = this.textSearch(rawQuery);
		}
		if (this.typedSearch?.searchType === 'move') this.results = this.groupBannedMoves(this.results || []);
		if (this.typedSearch?.searchType === 'item') {
			this.results = this.groupBannedItems(this.results || []);
			if (Dex.getTeambuilderMods(this.typedSearch.formatid).includes('fortemons')) {
				this.results = this.groupBannedMoves(this.results);
				const moves = this.cleanSections(this.results.filter(row => row[0] === 'header' || row[0] === 'move'));
				const items = this.cleanSections(this.results.filter(row => row[0] !== 'move'));
				this.results = [...moves, ...items];
			}
		}
		if (this.typedSearch?.searchType === 'ability') this.results = this.groupBannedAbilities(this.results || []);
		if (this.typedSearch?.searchType === 'pokemon') {
			this.results = this.groupBannedPokemon(this.results || []);
			this.results = this.groupGods(this.results);
		}
		this.selection = this.getFirstResultIndex();
		return true;
	}

	private cleanSections(rows: SearchRow[]): SearchRow[] {
		return rows.filter((row, i) => row[0] !== 'header' || (rows[i + 1] && rows[i + 1][0] !== 'header'));
	}

	private groupBannedPokemon(rows: SearchRow[]): SearchRow[] {
		const search = this.typedSearch!;
		const banned: SearchRow[] = [];
		const seen: string[] = [];
		const matches = (row: SearchRow) => {
			if (row[0] !== 'pokemon') return false;
			if (this.filters?.some(([type]) => type === 'stone')) {
				const species = this.dex.species.get(row[1]);
				if (species.requiredItems.length || species.battleOnly || species.isMega || species.isPrimal ||
					search.filter(row, [['pokefilter', 'restricted']])) return false;
			}
			return search.filter(row, [['pokefilter', 'banned']]);
		};
		const rest = rows.filter(row => {
			if (!matches(row)) return true;
			if (!seen.includes(row[1])) banned.push(row);
			seen.push(row[1]);
			return false;
		});
		// Blank native searches omit the illegal complement. Show format bans
		// here too, while unavailable species stay in the ordinary Illegal pool.
		if (!this.query) for (const row of search.baseIllegalResults || []) {
			if (seen.includes(row[1]) || !matches(row) || this.filters && !search.filter(row, this.filters)) continue;
			banned.push(row);
			seen.push(row[1]);
		}
		if (!banned.length) return rows;
		search.sort(banned, this.sortCol && !['type', 'ability'].includes(this.sortCol) ? this.sortCol : 'name',
			this.reverseSort);
		const clean = this.cleanSections(rest);
		const illegal = clean.findIndex(row => row[0] === 'header' &&
			(row[1] === TL`Illegal results` || row[1] === TL`Illegal Pokémon`));
		clean.splice(illegal < 0 ? clean.length : illegal, 0, ['header', TL`Banned Pokémon`], ...banned);
		return clean;
	}

	private groupBannedItems(rows: SearchRow[]): SearchRow[] {
		const search = this.typedSearch!;
		const banned: string[] = Dex.getTeambuilderFormatData(search.formatid)?.bannedItems || [];
		const stones = search.getMnmStones();
		const extracted: SearchRow[] = [];
		const seen: string[] = [];
		const rest = rows.filter(row => {
			if (row[0] !== 'item' || !banned.includes(row[1]) || stones.includes(row[1])) return true;
			if (!seen.includes(row[1])) extracted.push(row);
			seen.push(row[1]);
			return false;
		});
		if (!extracted.length) return rows;
		const clean = this.cleanSections(rest);
		const illegal = clean.findIndex(row => row[0] === 'header' &&
			(row[1] === TL`Illegal results` || row[1] === TL`Illegal Items`));
		clean.splice(illegal < 0 ? clean.length : illegal, 0, ['header', TL`Banned Items`], ...extracted);
		return clean;
	}

	private groupBannedAbilities(rows: SearchRow[]): SearchRow[] {
		const banned = Dex.getTeambuilderFormatData(this.typedSearch!.formatid)?.bannedAbilities || [];
		const extracted: SearchRow[] = [];
		const rest = rows.filter(row => {
			if (row[0] !== 'ability' || !banned.includes(row[1])) return true;
			extracted.push(row);
			return false;
		});
		if (!extracted.length) return rows;
		const clean = this.cleanSections(rest);
		const illegal = clean.findIndex(row => row[0] === 'header' && row[1] === TL`Illegal results`);
		clean.splice(illegal < 0 ? clean.length : illegal, 0, ['header', TL`Banned Abilities`], ...extracted);
		return clean;
	}

	private groupGods(rows: SearchRow[]): SearchRow[] {
		const search = this.typedSearch!;
		if (!Dex.getTeambuilderMods(search.formatid).includes('godlygift')) return rows;
		const gods: SearchRow[] = [];
		const seen: string[] = [];
		const rest = rows.filter(row => {
			if (row[0] !== 'pokemon' || !this.isGodCandidate(row[1])) return true;
			if (!seen.includes(row[1])) gods.push(row);
			seen.push(row[1]);
			return false;
		});
		if (!this.query) {
			for (const id of Object.keys(BattlePokedex)) {
				if (seen.includes(id) || !this.isGodCandidate(id)) continue;
				const row: SearchRow = ['pokemon', id as ID];
				if (!this.filters || search.filter(row, this.filters)) gods.push(row);
			}
		}
		if (!gods.length) return rows;
		if (this.sortCol && !['type', 'ability'].includes(this.sortCol)) {
			search.sort(gods, this.sortCol, this.reverseSort);
		}
		const clean = this.cleanSections(rest);
		const sortIndex = clean.findIndex(row => row[0] === 'sortpokemon');
		if (sortIndex > 0) clean.unshift(...clean.splice(sortIndex, 1));
		const hasGod = this.team?.some(set => !!Dex.getGodlyGiftDonor(set, search.formatid));
		const illegal = clean.findIndex(row => row[0] === 'header' &&
			(row[1] === TL`Illegal results` || row[1] === TL`Illegal Pokémon`));
		const index = hasGod ? (illegal < 0 ? clean.length : illegal) : (clean[0]?.[0] === 'sortpokemon' ? 1 : 0);
		clean.splice(index, 0, ['header', TL`Gods`], ...gods);
		return clean;
	}

	isGodCandidate(id: string): boolean {
		const search = this.typedSearch;
		if (!search || !Dex.getTeambuilderMods(search.formatid).includes('godlygift') ||
			!BattlePokedex[id] || BattlePokedex[id].exists === false) return false;
		return Dex.isGodlyGiftSpecies(this.dex.species.get(id), search.formatid);
	}

	getDisplayIllegalLabel(id: ID): string | null {
		const label = this.illegalLabel(id);
		return label === 'Banned' || label === 'Restricted' ||
			(this.typedSearch?.searchType === 'pokemon' && this.isGodCandidate(id)) ? null : label;
	}

	private groupBannedMoves(rows: SearchRow[]): SearchRow[] {
		const search = this.typedSearch!;
		if (this.filters?.some(([type, id]) => type === 'moveflag' && ['hackmons', 'customgame'].includes(id))) return rows;
		const banned: ID[] = [...Dex.getTeambuilderBannedMoves(search.formatid)];
		const fortes = search.searchType === 'item' ? search.getForteMoves(true) : null;
		if (fortes) banned.push(...(Dex.getTeambuilderFormatData(search.formatid)?.restrictedMoves || [])
			.filter((id: ID) => !banned.includes(id)));
		const restricted = Dex.getTeambuilderMods(search.formatid).includes('revelationmons') &&
			this.moveSlot >= 0 && this.moveSlot < search.getTypes(this.dex.species.get(search.species)).length ?
			Dex.getTeambuilderFormatData(search.formatid)?.restrictedMoves || [] : [];
		if (!banned.length && !restricted.length) return rows;
		const learned = fortes || (search.baseResults || search.getBaseResults())
			.filter(row => row[0] === 'move').map(row => row[1]);
		const bannedRows: SearchRow[] = [];
		const restrictedRows: SearchRow[] = [];
		const rest = rows.filter(row => {
			if (row[0] !== 'move' || !learned.includes(row[1]) ||
				!banned.includes(row[1]) && !restricted.includes(row[1])) return true;
			const isBanned = banned.includes(row[1]);
			(isBanned ? bannedRows : restrictedRows).push(row);
			search.illegalReasons![row[1]] = isBanned ? 'Banned' : 'Restricted';
			return false;
		});
		if (!bannedRows.length && !restrictedRows.length) return rows;
		const clean = this.cleanSections(rest);
		const illegal = clean.findIndex(row => row[0] === 'header' && row[1] === TL`Illegal results`);
		const grouped: SearchRow[] = [];
		if (restrictedRows.length) grouped.push(['header', TL`Restricted Moves`], ...restrictedRows);
		if (bannedRows.length) grouped.push(['header', fortes ? TL`Banned Fortemons Moves` : TL`Banned Moves`], ...bannedRows);
		clean.splice(illegal < 0 ? clean.length : illegal, 0, ...grouped);
		return clean;
	}

	getFirstResultIndex() {
		if (!this.results) return 0;
		for (let i = 0; i < this.results.length; i++) {
			if (!DexSearch.unselectableResultTypes.includes(this.results[i][0])) return i;
		}
		return 0;
	}

	moveSelection(offset: 1 | -1) {
		if (!this.results?.length) return false;
		let index = this.selection;
		do {
			index += offset;
		} while (this.results[index] && DexSearch.unselectableResultTypes.includes(this.results[index][0]));
		if (!this.results[index]) return false;
		this.selection = index;
		this.resultsComponent?.scrollSelectedResult();
		this.resultsComponent?.updateSelection();
		return true;
	}

	selectResult(index = this.selection): SearchRow | null {
		let result = this.results?.[index];
		while (result && DexSearch.unselectableResultTypes.includes(result[0])) {
			index++;
			result = this.results?.[index];
		}
		if (!result) return null;
		if (this.addFilter(result)) {
			this.selection = 0;
			return null;
		}
		return result;
	}

	/** Will have a `|slot` after move names if there are move slots in the result */
	getResultName(result: SearchRow): string {
		if (['weak', 'resists', 'moveflag', 'movecoverage', 'pokefilter'].includes(result[0]) || this.negatedQuery) {
			return this.getFilterName((this.negatedQuery ? '!' : '') + result[0], result[1]);
		}
		switch (result[0]) {
		case 'pokemon':
			return this.dex.species.get(result[1]).name;
		case 'item': case 'stone':
			return this.dex.items.get(result[1]).name;
		case 'ability':
			return this.dex.abilities.get(result[1]).name;
		case 'move':
			if (result[1].startsWith('_')) {
				const [slot, moveid] = result[1].slice(1).split('_');
				return this.dex.moves.get(moveid).name + '|' + slot;
			}
			return this.dex.moves.get(result[1]).name;
		case 'or': case 'into': case 'from': return this.getFilterName(result[0], result[1]);
		case 'html':
		case 'header':
			return '';
		default:
			return result[1];
		}
	}

	getFilterName(type: string, value: string): string {
		if (type.startsWith('!')) return '!' + this.getFilterName(type.slice(1), value);
		switch (type) {
		case 'weak': return 'Weak ' + this.capitalizeFirst(value);
		case 'resists': return 'Resists ' + this.capitalizeFirst(value);
		case 'type': case 'category': return this.capitalizeFirst(value);
		case 'stone': return this.dex.items.get(value).name;
		case 'into': return TL`Into` + ' ' + this.dex.species.get(value).name;
		case 'from': return this.dex.species.get(value).name + ' ' + TL`Into`;
		case 'moveflag': return this.getMovePropertyName(value);
		case 'pokefilter': return this.getPokemonFilterName(value);
		case 'movecoverage': return TL`Coverage` + ' ' + value;
		case 'or': return '(' + readSearchOr(value).map(([kind, target]) => this.getFilterName(kind, target)).join(' | ') + ')';
		case 'move': return this.dex.moves.get(value).name;
		case 'ability': return this.dex.abilities.get(value).name;
		case 'pokemon': return this.dex.species.get(value).name;
		default: return value;
		}
	}

	getFilterPrefix(type: string): string {
		if (!['type', 'weak', 'resists', 'ability', 'move', 'tier', 'egggroup', 'category',
			'moveflag', 'movecoverage', 'pokefilter'].includes(type)) {
			return '';
		}
		return (this.negatedQuery ? '!' : '') + (type === 'weak' ? 'Weak ' : type === 'resists' ? 'Resists ' : '');
	}

	getPokemonFilterName(id: string): string {
		switch (id) {
		case 'mega': return TL`Mega`;
		case 'fe': return TL`Fully Evolved`;
		case 'recovery': return TL`Recovery`;
		case 'pivot': return TL`Pivot`;
		case 'phaze': return TL`Phaze`;
		case 'priority': return TL`Priority`;
		case 'removal': return TL`Removal`;
		case 'legendary': return TL`Legendary`;
		case 'boxlegend': return TL`Box Legends`;
		case 'mythical': return TL`Mythical`;
		case 'hazards': return TL`Hazards`;
		case 'selfko': return TL`Self KO`;
		case 'restricted': return TL`Restricted`;
		case 'banned': return TL`Banned`;
		case 'realbulk': return TL`Real Bulk`;
		case 'stage1': return TL`Stage 1`;
		case 'stage2': return TL`Stage 2`;
		case 'stage3': return TL`Stage 3`;
		}
		return id;
	}

	getPokemonFilterSuggestions(query: string): SearchRow[] {
		const id = toID(query);
		return Object.keys(POKEMON_FILTERS).filter(key => {
			const filter = POKEMON_FILTERS[key];
			if (filter.crossEvolution && !Dex.isCrossEvolution(this.typedSearch?.formatid || '')) return false;
			if (this.negatedQuery && filter.noNegate) return false;
			return [key, filter.name, ...filter.aliases].some(name => toID(name).startsWith(id));
		}).map(key => ['pokefilter', toID(key)] as SearchRow);
	}

	private parseOrBranch(text: string): SearchFilter | null {
		text = text.trim();
		const negated = text.startsWith('!');
		if (negated) text = text.slice(1).trim();
		const wrap = (type: string, value: string): SearchFilter => [(negated ? '!' : '') + type, value];
		const id = toID(text);
		const matchedType = this.dex.types.names().find(type => toID(type) === id);
		if (matchedType) return wrap('type', matchedType);
		if (this.typedSearch?.searchType === 'move') {
			const matchedCategory = ['Physical', 'Special', 'Status'].find(category => toID(category) === id);
			if (matchedCategory) return wrap('category', matchedCategory);
			const property = Object.keys(MOVE_PROPERTY_FILTERS).find(key => key !== 'new' &&
				!MOVE_PROPERTY_FILTERS[key].noNegate &&
				[key, MOVE_PROPERTY_FILTERS[key].name, ...MOVE_PROPERTY_FILTERS[key].aliases].some(name => toID(name) === id));
			if (property) return wrap('moveflag', property);
			if (this.isCoverageQuery(text)) {
				const targets = text.replace(/^(coverage|cov)\s*/i, '').split(/[\s,/]+/).filter(Boolean);
				const types = targets.map(target => this.dex.types.names().find(type => toID(type) === toID(target)));
				if (types.length && types.every(Boolean)) return wrap('movecoverage', types.join('/'));
			}
			return null;
		}
		if (this.typedSearch?.searchType !== 'pokemon') return null;
		const property = this.getPokemonFilterSuggestions(text).find(row => {
			const filter = POKEMON_FILTERS[row[1]];
			return !filter.noNegate && [row[1], filter.name, ...filter.aliases].some(name => toID(name) === id);
		});
		if (property) return wrap('pokefilter', property[1]);
		const normalized = this.normalizeFilterQuery(text);
		const matchup = ['weak', 'resists'].find(mode => normalized.startsWith(mode));
		if (matchup) {
			const target = this.dex.types.names().find(type => toID(type) === normalized.slice(matchup.length));
			if (target) return wrap(matchup, target);
		}
		const explicit = /^(move|ability|tier|egggroup)\s*:\s*(.+)$/i.exec(text);
		const value = explicit ? explicit[2] : text;
		if (!explicit || explicit[1].toLowerCase() === 'ability') {
			const ability = this.dex.abilities.get(value);
			if (ability.exists) return wrap('ability', ability.name);
		}
		if (!explicit || explicit[1].toLowerCase() === 'move') {
			const move = this.dex.moves.get(value);
			if (move.exists) return wrap('move', move.id);
		}
		if ((!explicit || explicit[1].toLowerCase() === 'tier') &&
			/^(ag|uber|ou|uubl|uu|rubl|ru|nubl|nu|publ|pu|zu|nfe|lc)$/i.test(value)) {
			return wrap('tier', /^uber$/i.test(value) ? 'Uber' : value.toUpperCase());
		}
		if (explicit?.[1].toLowerCase() === 'egggroup') {
			const matchedEgg = ['Monster', 'Water 1', 'Bug', 'Flying', 'Field', 'Fairy', 'Grass', 'Human-Like', 'Water 3',
				'Mineral', 'Amorphous', 'Water 2', 'Ditto', 'Dragon', 'Undiscovered'].find(egg => toID(egg) === toID(value));
			if (matchedEgg) return wrap('egggroup', matchedEgg);
		}
		return null;
	}

	getOrSuggestion(id: string): SearchRow | undefined {
		return this.orCandidates[id];
	}
	getAutocompleteQuery(): string {
		return this.query.includes('|') ? this.autocompleteQuery : this.query;
	}
	private orBranchForSuggestion(row: SearchRow): SearchFilter | null {
		const type = row[0];
		let value = row[1];
		if (type === 'pokefilter') {
			if (!POKEMON_FILTERS[value] || POKEMON_FILTERS[value].noNegate) return null;
		} else if (type === 'moveflag') {
			if (!MOVE_PROPERTY_FILTERS[value] || MOVE_PROPERTY_FILTERS[value].noNegate || value === 'new') return null;
		} else if (['type', 'weak', 'resists', 'category'].includes(type)) {
			value = this.capitalizeFirst(value);
		} else if (type === 'ability') {
			value = this.dex.abilities.get(value).name;
		} else if (type === 'move') {
			value = this.dex.moves.get(value).id;
		} else if (type === 'tier') {
			const tiers: { [id: string]: string } = { uber: 'Uber', caplc: 'CAP LC', capnfe: 'CAP NFE' };
			value = tiers[value] || value.toUpperCase();
		} else if (type === 'egggroup') {
			return this.parseOrBranch((this.negatedQuery ? '!' : '') + 'egggroup: ' + value);
		}
		return [(this.negatedQuery ? '!' : '') + type, value];
	}

	private orSuggestions(query: string): SearchRow[] {
		this.pendingOr = null;
		this.orCandidates = Object.create(null);
		this.exactMatch = false;
		const parts = query.split('|');
		let prior: SearchFilter | undefined;
		const branches: SearchFilter[] = [];
		if (!parts[0].trim()) {
			prior = this.filters?.[this.filters.length - 1];
			if (!prior) return [['header', TL`Complete each filter on either side of |`]];
			branches.push(...(prior[0] === 'or' ? readSearchOr(prior[1]) : [prior]));
			parts.shift();
		}
		const tail = parts.pop()!.trimStart();
		const duplicate = (branch: SearchFilter) => branches.some(existing =>
			existing[0] === branch[0] && existing[1] === branch[1]);
		for (const text of parts) {
			const branch = this.parseOrBranch(text);
			if (!branch) return [['header', TL`Complete each filter on either side of |`]];
			if (!duplicate(branch)) branches.push(branch);
		}
		const originalQuery = this.query;
		const originalFilters = this.filters;
		this.query = tail;
		this.autocompleteQuery = tail;
		this.filters = prior ? this.filters!.slice(0, -1) : this.filters;
		let suggestions: SearchRow[];
		try {
			if (tail) {
				suggestions = this.textSearch(tail);
			} else {
				this.negatedQuery = false;
				suggestions = [['header', DexSearch.getTypeName('type')],
					...this.dex.types.names().map(type => ['type', toID(type)] as SearchRow)];
				if (this.typedSearch?.searchType === 'move') suggestions.push(
					['header', DexSearch.getTypeName('category')],
					...['physical', 'special', 'status'].map(id => ['category', id as ID] as SearchRow),
					['header', DexSearch.getTypeName('moveflag')], ...this.getFilterSuggestions(''));
				if (this.typedSearch?.searchType === 'pokemon') suggestions.push(
					['header', TL`Filters`], ...this.getPokemonFilterSuggestions(''));
			}
		} finally {
			this.query = originalQuery;
			this.filters = originalFilters;
		}
		const rows: SearchRow[] = [];
		const allowed = this.typedSearch?.searchType === 'move' ? ['type', 'category', 'moveflag', 'movecoverage'] :
			['type', 'weak', 'resists', 'move', 'ability', 'tier', 'egggroup', 'pokefilter'];
		for (const row of suggestions!) {
			if (row[0] === 'header') { rows.push(row); continue; }
			if (!allowed.includes(row[0])) continue;
			const branch = this.orBranchForSuggestion(row);
			if (!branch || duplicate(branch)) continue;
			const value = encodeURIComponent(JSON.stringify([...branches, branch]));
			if (!readSearchOr(value).length || this.orCandidates[value]) continue;
			this.orCandidates[value] = row;
			rows.push(['or', value as ID]);
		}
		if (!Object.keys(this.orCandidates).length) return [['header', TL`Complete each filter on either side of |`]];
		this.pendingOr = { value: '', prior };
		return this.cleanSections(rows);
	}

	isCoverageQuery(query: string): boolean {
		return this.typedSearch?.searchType === 'move' && /^!?\s*(coverage|cov)(\s|$)/i.test(query.trimStart());
	}

	private coverageSuggestions(query: string): SearchRow[] {
		const arg = query.replace(/^(coverage|cov)\s*/i, '');
		const tokens = arg.split(/[\s,/]+/).filter(Boolean).map(toID);
		const partial = arg && !/[\s,/]$/.test(arg) ? tokens.pop() || '' : '';
		const types = this.dex.types.names().filter(type => type !== 'Stellar');
		const findType = (id: string) => types.find(type => toID(type) === id);
		const fixed: string[] = [];
		for (const id of tokens) {
			const type = findType(id);
			if (!type) return [['html', TL`Unknown defending type.`]];
			if (!fixed.includes(type)) fixed.push(type);
		}
		const rows: SearchRow[] = [];
		if (fixed.length && !partial) rows.push(['movecoverage', fixed.join('/') as ID]);
		const candidates = types.filter(type => !fixed.includes(type) && toID(type).startsWith(partial));
		candidates.sort((a, b) => Number(toID(b) === partial) - Number(toID(a) === partial));
		for (const type of candidates) rows.push(['movecoverage', [...fixed, type].join('/') as ID]);
		return rows;
	}

	getMovePropertyName(id: string): string {
		switch (id) {
		case 'multihit': return TL`Multihit`;
		case 'technician': return TL`Technician`;
		case 'new': return TL`New`;
		case 'sf': return TL`Sheer Force`;
		case 'slicing': return TL`Slicing`;
		case 'recoil': return TL`Recoil`;
		case 'stab': return TL`STAB`;
		case 'contact': return TL`Contact`;
		case 'punch': return TL`Punch`;
		case 'recovery': return TL`Recovery`;
		case 'crit': return TL`Crit`;
		case 'dance': return TL`Dance`;
		case 'priority': return TL`Priority`;
		case 'sound': return TL`Sound`;
		case 'phaze': return TL`Phaze`;
		case 'boostsstats': return TL`Boosts Stats`;
		case 'lowersstats': return TL`Lowers Stats`;
		case 'lowerstargetstats': return TL`Lowers Target Stats`;
		case 'bullet': return TL`Bullet`;
		case 'pulse': return TL`Pulse`;
		case 'powder': return TL`Powder`;
		case 'bite': return TL`Bite`;
		case 'wind': return TL`Wind`;
		case 'removal': return TL`Removal`;
		case 'hazards': return TL`Hazards`;
		case 'pivot': return TL`Pivot`;
		case 'trapping': return TL`Trapping`;
		case 'selfko': return TL`Self KO`;
		case 'burn': return TL`Burns`;
		case 'paralyze': return TL`Paralyzes`;
		case 'sleep': return TL`Sleeps`;
		case 'poison': return TL`Poisons`;
		case 'freeze': return TL`Freezes`;
		case 'natdex': return TL`National Dex`;
		case 'customgame': return TL`Custom Game`;
		case 'hackmons': return TL`Hackmons`;
		case 'bypass': return TL`Bypasses Substitute`;
		case 'spread': return TL`Spread`;
		default: return id;
		}
	}

	getMovePropertyMatchEnd(id: string): number {
		const name = this.getMovePropertyName(id);
		const query = toID(this.getAutocompleteQuery());
		for (let end = 1; end <= name.length; end++) {
			if (toID(name.slice(0, end)) === query) return end;
		}
		return query ? name.length : 0;
	}

	private normalizeFilterQuery(query: string): string {
		const id = toID(query);
		const aliases: [string, string][] = [
			['resistantto', 'resists'], ['resistances', 'resists'], ['resistance', 'resists'],
			['resistant', 'resists'], ['resists', 'resists'], ['resist', 'resists'],
			['weaknesses', 'weak'], ['weakness', 'weak'], ['weakto', 'weak'],
			['megastones', 'stone'], ['megastone', 'stone'], ['mixandmega', 'stone'],
			['mixnmega', 'stone'], ['mixmega', 'stone'], ['stones', 'stone'], ['stone', 'stone'],
			['mega', 'stone'], ['mnm', 'stone'], ['mm', 'stone'],
		];
		const leadingType = this.dex.types.names().find(type => id.startsWith(toID(type)) && id.length > toID(type).length);
		if (leadingType) {
			const typeid = toID(leadingType);
			const suffix = id.slice(typeid.length);
			const match = aliases.find(([alias, canonical]) => (canonical === 'weak' || canonical === 'resists') &&
				(alias === suffix || (suffix.length >= 2 && alias.startsWith(suffix))));
			if (match) return match[1] + typeid;
			if (suffix === 'weak') return 'weak' + typeid;
		}
		// A real item or donor name takes precedence over a search alias:
		// Meganiumite starts with "mega", and Stone Plate starts with "stone".
		if (!aliases.some(([alias]) => alias === id) &&
			this.hasStoneQueryMatch(id)) {
			return 'stone' + id;
		}
		for (const [alias, canonical] of aliases) {
			if (id.startsWith(alias)) {
				const target = id.slice(alias.length);
				// Prefer the split that names a real candidate. Otherwise "stones"
				// would swallow the S in "stone Salamencite" or "stone Stone Plate".
				if (canonical === 'stone' && target &&
					!this.hasStoneQueryMatch(target)) continue;
				return canonical + target;
			}
			if (id.length >= 3 && alias.startsWith(id) && !canonical.startsWith(id)) return canonical;
		}
		return id;
	}

	private hasStoneQueryMatch(query: string): boolean {
		return !!this.typedSearch?.getMnmStones().some(item => this.stoneQueryMatches(item, query));
	}

	private stoneQueryMatches(id: ID, query: string): boolean {
		const resolved = toID(window.BattleAliases?.[query] || query);
		if (id.startsWith(query) || id.startsWith(resolved)) return true;
		const donor = Dex.getMixAndMegaForme(this.dex, this.dex.items.get(id));
		return !!donor && (donor.base.id.startsWith(resolved) || donor.forme.id.startsWith(resolved));
	}

	getStoneMatchEnd(id: string): number {
		const query = this.normalizeFilterQuery(this.getAutocompleteQuery()).replace(/^stone/, '');
		if (!query) return 0;
		const name = this.dex.items.get(id).name;
		for (let end = 1; end <= name.length; end++) {
			if (toID(name.slice(0, end)) === query) return end;
		}
		return this.stoneQueryMatches(toID(id), query) ? name.length : 0;
	}

	getMatchupPrefixHighlight(type: string): number {
		if (type !== 'weak' && type !== 'resists') return 0;
		const query = this.normalizeFilterQuery(this.getAutocompleteQuery());
		if (!query) return 0;
		const prefix = type === 'weak' ? 'Weak' : 'Resists';
		const normalized = toID(prefix);
		if (normalized.startsWith(query)) {
			for (let end = 1; end <= prefix.length; end++) {
				if (toID(prefix.slice(0, end)) === query) return end;
			}
		}
		if (query.startsWith(normalized)) return prefix.length;
		return type === 'weak' && query.startsWith('weak') ? 4 : 0;
	}

	getMatchupHighlight(id: string): number {
		const query = this.normalizeFilterQuery(this.getAutocompleteQuery()).replace(/^(?:weak|resists)/, '');
		return query && id.startsWith(query) ? query.length : 0;
	}

	setType(searchType: SearchType | '', format = '' as ID, speciesOrSet: ID | Dex.PokemonSet = '' as ID) {
		this.negatedQuery = false;
		// invalidate caches
		this.results = null;

		if (searchType !== this.typedSearch?.searchType) {
			this.filters = null;
			this.sortCol = null;
		}
		this.typedSearch = this.getTypedSearch(searchType, format, speciesOrSet);
		this.numAbilityCols = 0;
		if (this.typedSearch) {
			this.dex = this.typedSearch.dex;
			if (searchType === 'pokemon' && this.dex.gen >= 3 && this.dex.modid !== 'gen7letsgo') {
				this.numAbilityCols = this.dex.gen < 5 ? 1 : 2;
			}
		}
	}
	getDisplayTypes(species: Dex.Species) {
		return this.typedSearch && (this.typedSearch.isMixAndMega() || Dex.isNicknameFormat(this.typedSearch.formatid) ||
			Dex.getTeambuilderMods(this.typedSearch.formatid).some(mod => ['thecardgame', 'bonustype'].includes(mod))) ?
			this.getTypes(species) : species.types;
	}

	getTypes(species: Dex.Species) {
		return this.typedSearch?.getTypes(species, this.filters) || species.types;
	}
	getAbilities(species: Dex.Species) {
		return this.typedSearch?.getPreviewSpecies(species, this.filters).abilities || species.abilities;
	}
	getNicknameFilterHeader(): string {
		const mods = this.typedSearch ? Dex.getTeambuilderMods(this.typedSearch.formatid) : [];
		return mods.includes('inheritance') ? TL`Inheritance Filters` : mods.includes('franticfusions') ?
			TL`Frantic Fusions Filters` : TL`Cross Evolution Filters`;
	}
	getDonorIconHTML(type: string, id: string): string {
		if (id.startsWith('_')) id = id.split('_').slice(2).join('_');
		const donor = type === 'into' || type === 'from' ? this.dex.species.get(id) :
			this.dex.species.get(this.typedSearch?.donors[toID(id)] || '');
		if (!donor.exists) return '';
		const title = (type === 'into' || type === 'from' ? '' : 'Shared by ') + donor.name;
		return `<span class="donor-icon" title="${Dex.sanitizeName(title)}" style="${Dex.getPokemonIcon(donor.id)}"></span>`;
	}

	getFormatFilterMatchEnd(type: string, id: string): number {
		const name = this.getFilterName(type, id);
		const query = toID(this.getAutocompleteQuery());
		for (let end = 1; end <= name.length; end++) {
			if (toID(name.slice(0, end)) === query) return end;
		}
		return 0;
	}

	getPokemonSelection(name: string): { species: string, nickname?: string } {
		if (this.typedSearch?.searchType !== 'pokemon' || !Dex.isNicknameFormat(this.typedSearch.formatid)) {
			return { species: name };
		}
		const into = this.filters?.find(filter => filter[0] === 'into')?.[1];
		const from = this.filters?.find(filter => filter[0] === 'from')?.[1];
		const species = this.dex.species.get(from || name);
		const donor = this.dex.species.get(into || (from ? name : ''));
		if (!Dex.getTeambuilderDonor(species, this.typedSearch.formatid, donor.name)) return { species: name };
		return { species: species.name, nickname: donor.name };
	}

	getPokemonFilterItem(): string | undefined {
		if (this.typedSearch?.searchType !== 'pokemon' || !this.typedSearch.isMixAndMega()) return;
		const id = this.filters?.find(filter => filter[0] === 'stone')?.[1];
		if (!id) return;
		const item = this.dex.items.get(id);
		return Dex.getMixAndMegaForme(this.dex, item) ? item.name : undefined;
	}

	getStonePreview(itemid: string) {
		const search = this.typedSearch;
		if (!search?.isMixAndMega() || !search.set?.species) return null;
		const item = search.dex.items.get(itemid);
		if (!Dex.getMixAndMegaForme(search.dex, item)) return null;
		return Dex.getMixAndMegaSpecies(search.dex.species.get(search.set.species), search.formatid, itemid);
	}
	isNoHoldsBarred(): boolean {
		return !!this.typedSearch && Dex.getTeambuilderMods(this.typedSearch.formatid).includes('noholdsbarred');
	}

	getCombinedStatsHTML(stats: Readonly<Dex.StatsTable>): string {
		return `<span class="col statcol"><em>HP</em><br />${stats.hp}</span>` +
			`<span class="col statcol"><em>Off</em><br />${stats.atk + stats.spa}</span>` +
			`<span class="col statcol"><em>Res</em><br />${stats.def + stats.spd}</span>` +
			`<span class="col statcol"><em>Spe</em><br />${stats.spe}</span>`;
	}

	getMove(id: string, slot = this.moveSlot): Dex.Move {
		const move = this.dex.moves.get(id);
		return this.typedSearch ? Dex.getTeambuilderMove(move, this.typedSearch.formatid, this.typedSearch.set, slot) : move;
	}
	getBaseStats(species: Dex.Species) {
		return this.typedSearch?.getBaseStats(species, this.filters) || species.baseStats;
	}

	capitalizeFirst(str: string) {
		return str.charAt(0).toUpperCase() + str.slice(1);
	}
	addFilter(entry: SearchFilter | SearchRow): boolean {
		if (!this.typedSearch) return false;
		entry = entry.slice() as SearchRow;
		let [type] = entry;
		const negated = type.startsWith('!') || this.negatedQuery;
		if (type.startsWith('!')) type = type.slice(1) as SearchType;
		if (type === 'or' && ['pokemon', 'move'].includes(this.typedSearch.searchType)) {
			if (!readSearchOr(entry[1]).length) return false;
			this.filters ||= [];
			const last = this.filters[this.filters.length - 1];
			const pending = this.pendingOr;
			if (last && pending?.prior && !!this.orCandidates[entry[1]] &&
				last[0] === pending.prior[0] && last[1] === pending.prior[1]) {
				this.filters.pop();
			}
			this.filters.push(['or', entry[1]]);
			this.pendingOr = null;
			this.results = null;
			return true;
		}

		if (this.typedSearch.searchType === 'pokemon') {
			if ((type === 'into' || type === 'from') && Dex.isNicknameFormat(this.typedSearch.formatid)) {
				const species = this.dex.species.get(entry[1]);
				if (negated || !species.exists || species.battleOnly ||
					(Dex.isCrossEvolution(this.typedSearch.formatid) ?
						(type === 'into' ? !Dex.isCrossEvolutionDonor(species, this.typedSearch.formatid) : !species.nfe) :
						(type === 'into' && !Dex.isNicknameDonor(species, this.typedSearch.formatid)))) return false;
				this.filters = (this.filters || []).filter(filter => filter[0] !== 'into' && filter[0] !== 'from');
				this.filters.push([type, species.id]);
				this.results = null;
				return true;
			}
			if (type === 'stone') {
				if (negated || !this.typedSearch.getMnmStones().includes(toID(entry[1]))) return false;
				this.filters = (this.filters || []).filter(filter => filter[0] !== 'stone');
				this.filters.push(['stone', toID(entry[1])]);
				this.results = null;
				return true;
			}
			if (type === 'pokefilter') {
				const filter = POKEMON_FILTERS[entry[1]];
				if (!filter || negated && filter.noNegate ||
					filter.crossEvolution && !Dex.isCrossEvolution(this.typedSearch.formatid)) return false;
			}
			if (type === this.sortCol) this.sortCol = null;
			if (!['type', 'weak', 'resists', 'move', 'ability', 'egggroup', 'tier', 'pokefilter'].includes(type)) return false;
			if (['type', 'weak', 'resists'].includes(type)) entry[1] = this.capitalizeFirst(entry[1]);
			if (type === 'move') entry[1] = toID(entry[1]);
			if (type === 'ability') entry[1] = this.dex.abilities.get(entry[1]).name;
			if (type === 'tier') {
				// very hardcode
				const tierTable: { [id: string]: string } = {
					uber: "Uber",
					caplc: "CAP LC",
					capnfe: "CAP NFE",
				};
				entry[1] = toID(entry[1]);
				entry[1] = tierTable[entry[1]] || entry[1].toUpperCase();
			}
			entry[0] = ((negated ? '!' : '') + type) as SearchType;
			if (!this.filters) this.filters = [];
			this.results = null;
			for (const filter of this.filters) {
				if (filter[0] === entry[0] && filter[1] === entry[1]) {
					return true;
				}
			}
			this.filters.push(entry.slice(0, 2) as SearchFilter);
			return true;
		} else if (this.typedSearch.searchType === 'move') {
			if (type === this.sortCol) this.sortCol = null;
			if (!['type', 'category', 'pokemon', 'moveflag', 'movecoverage', 'pokefilter'].includes(type)) return false;
			if (type === 'moveflag' && (!Object.keys(MOVE_PROPERTY_FILTERS).includes(entry[1]) ||
				(negated && MOVE_PROPERTY_FILTERS[entry[1]].noNegate))) return false;
			if (type === 'movecoverage') {
				const types = entry[1].split('/').map(id => this.dex.types.get(id));
				if (!types.length || types.some(effect => !effect.exists || effect.name === 'Stellar')) return false;
				entry[1] = types.map(effect => effect.name).join('/');
			}
			if (type === 'type') entry[1] = this.capitalizeFirst(entry[1]);
			if (type === 'category') entry[1] = this.capitalizeFirst(entry[1]);
			if (type === 'pokemon') entry[1] = toID(entry[1]);
			entry[0] = ((negated ? '!' : '') + type) as SearchType;
			if (!this.filters) this.filters = [];
			if (!this.filters.some(filter => filter[0] === entry[0] && filter[1] === entry[1])) {
				this.filters.push(entry.slice(0, 2) as SearchFilter);
			}
			this.results = null;
			return true;
		}
		return false;
	}

	removeFilter(entry?: SearchFilter): boolean {
		if (!this.filters) return false;
		if (entry) {
			const filterid = entry.join(':');
			let deleted: string[] | null = null;
			// delete specific filter
			for (let i = 0; i < this.filters.length; i++) {
				if (filterid === this.filters[i].join(':')) {
					deleted = this.filters[i];
					this.filters.splice(i, 1);
					break;
				}
			}
			if (!deleted) return false;
		} else {
			this.filters.pop();
		}
		if (!this.filters.length) this.filters = null;
		this.results = null;
		return true;
	}

	toggleSort(sortCol: string) {
		if (this.sortCol === sortCol) {
			if (!this.reverseSort) {
				this.reverseSort = true;
			} else {
				this.sortCol = null;
				this.reverseSort = false;
			}
		} else {
			this.sortCol = sortCol;
			this.reverseSort = false;
		}
		this.results = null;
	}

	filterLabel(filterType: string) {
		if (filterType === 'move' && this.typedSearch?.searchType === 'item' &&
			Dex.getTeambuilderMods(this.typedSearch.formatid).includes('fortemons')) return null;
		if (this.typedSearch && this.typedSearch.searchType !== filterType) {
			return 'Filter';
		}
		return null;
	}
	illegalLabel(id: ID) {
		const search = this.typedSearch;
		const data = search && Dex.getTeambuilderFormatData(search.formatid);

		if (search?.searchType === 'ability' && data?.bannedAbilities.includes(id)) return 'Banned';
		if (search?.searchType === 'item' && data?.bannedItems.includes(id)) return 'Banned';
		if (search?.searchType === 'item' && Dex.getTeambuilderMods(search.formatid).includes('fortemons') &&
			this.dex.moves.get(id).exists && !this.dex.items.get(id).exists) {
			return search.getForteMoves().includes(id) ? null : search.getForteMoves(true).includes(id) ? 'Banned' : 'Illegal';
		}
		if (search?.searchType === 'item' && search.getMnmBannedItems().includes(id)) return 'Banned';
		return this.typedSearch?.illegalReasons?.[id] || null;
	}

	getTier(species: Dex.Species) {
		return this.typedSearch?.getTier(species) || '';
	}

	textSearch(query: string): SearchRow[] {
		if (query.includes('|') && ['pokemon', 'move'].includes(this.typedSearch?.searchType || '')) {
			return this.orSuggestions(query);
		}
		const searchType = this.typedSearch?.searchType;
		if (searchType === 'item' && this.typedSearch?.isMixAndMega()) {
			const rows = this.searchIndex(query);
			const stones = this.typedSearch.getMnmStones();
			const stoneRows = rows.filter(row => row[0] === 'item' && stones.includes(row[1]));
			const rest = rows.filter(row => row[0] !== 'item' || !stones.includes(row[1]));
			if (!stoneRows.length) return rows;
			return [...this.typedSearch.groupMnmItems(stoneRows),
				...rest.filter((row, i) => row[0] !== 'header' || (rest[i + 1] && rest[i + 1][0] !== 'header'))];
		}
		if (searchType !== 'pokemon' && searchType !== 'move') return this.searchIndex(query);
		this.negatedQuery = /^\s*!/.test(query);
		const body = (this.isCoverageQuery(query) ? query.trimStart() : query.trim()).replace(/^!\s*/, '');
		const types = this.dex.types.names();
		let rows = body ? this.searchIndex(body) : [];
		if (!body && this.negatedQuery) {
			rows = [['header', DexSearch.getTypeName('type')], ...types.map(type => ['type', toID(type)] as SearchRow)];
			if (searchType === 'move') rows.push(['header', DexSearch.getTypeName('category')],
				...['physical', 'special', 'status'].map(id => ['category', id as ID] as SearchRow),
				['header', DexSearch.getTypeName('moveflag')], ...this.getFilterSuggestions(''));
			if (searchType === 'pokemon') rows.push(['header', TL`Filters`], ...this.getPokemonFilterSuggestions(''));
		}
		if (this.negatedQuery) {
			const filterTypes = searchType === 'pokemon' ?
				['type', 'weak', 'resists', 'move', 'ability', 'tier', 'egggroup', 'pokefilter'] :
				['type', 'category', 'moveflag', 'movecoverage'];
			rows = rows.filter(([type]) => type === 'header' || filterTypes.includes(type));
		}
		if (this.filters) rows = rows.filter(row => this.typedSearch!.filter(row, this.filters!));
		if (searchType === 'pokemon' && this.typedSearch?.illegalReasons) {
			const illegal: SearchRow[] = [];
			rows = rows.filter(row => {
				if (row[0] === 'pokemon' && this.illegalLabel(row[1])) {
					illegal.push(row);
					return false;
				}
				return row[0] !== 'header' || (row[1] !== TL`Illegal Pokémon` && row[1] !== TL`Illegal results`);
			});
			rows = rows.filter((row, i) => row[0] !== 'header' || (rows[i + 1] && rows[i + 1][0] !== 'header'));
			if (illegal.length) rows.push(['header', TL`Illegal Pokémon`], ...illegal);
		}
		this.results = rows.filter((row, i) => row[0] !== 'header' || (rows[i + 1] && rows[i + 1][0] !== 'header'));
		return this.results;
	}

	/** Format-aware filter candidates participate in matching before fuzzy search is considered. */
	private getFilterSuggestions(query: string): SearchRow[] {
		if (this.typedSearch?.searchType === 'move') {
			if (this.isCoverageQuery(query)) return this.coverageSuggestions(query);
			const normalized = toID(query);
			return Object.keys(MOVE_PROPERTY_FILTERS).filter(id => {
				if (this.negatedQuery && MOVE_PROPERTY_FILTERS[id].noNegate) return false;
				if (id === 'new' && !/hackmons|bh$|stabmons|staaabmons/.test(this.typedSearch!.format) &&
					!Dex.getTeambuilderMods(this.typedSearch!.formatid).some(mod =>
						['crossevolution', 'convergence', 'alphabetcup', 'inheritance', 'typemons', 'camove'].includes(mod)) &&
						!this.filters?.some(([type, value]) => type === 'moveflag' && value === 'hackmons')) return false;
				const property = MOVE_PROPERTY_FILTERS[id];
				return [id, property.name, ...property.aliases].some(name => toID(name).startsWith(normalized));
			}).sort((a, b) => {
				const exact = (id: string) => [id, MOVE_PROPERTY_FILTERS[id].name, ...MOVE_PROPERTY_FILTERS[id].aliases]
					.some(name => toID(name) === normalized);
				return Number(exact(b)) - Number(exact(a));
			}).map(id => ['moveflag', toID(id)] as SearchRow);
		}
		if (this.typedSearch?.searchType !== 'pokemon' || !query && !this.negatedQuery) return [];
		const normalized = this.normalizeFilterQuery(query);
		const types = this.dex.types.names();
		const rows: SearchRow[] = this.getPokemonFilterSuggestions(query);
		(['weak', 'resists'] as const).forEach(mode => {
			if (!normalized.startsWith(mode)) return;
			rows.push(...types.filter(type => toID(mode + type).startsWith(normalized))
				.map(type => [mode, toID(type)] as SearchRow));
		});
		if (!this.negatedQuery && Dex.isNicknameFormat(this.typedSearch.formatid)) {
			const into = /^into\s+(.+)$/i.exec(query.trim());
			const from = /^(.+?)\s+into$/i.exec(query.trim());
			const text = into?.[1] || from?.[1];
			if (text) {
				const exact = this.dex.species.get(text);
				const candidates = [exact, ...Object.keys(BattlePokedex).filter(id => id.startsWith(toID(text)))
					.map(id => this.dex.species.get(id))];
				const seen: string[] = [];
				for (const species of candidates) {
					if (!species.exists || species.battleOnly || seen.includes(species.id)) continue;
					if (Dex.isCrossEvolution(this.typedSearch.formatid) ?
						(into ? !Dex.isCrossEvolutionDonor(species, this.typedSearch.formatid) : !species.nfe) :
						(into && !Dex.isNicknameDonor(species, this.typedSearch.formatid))) continue;
					rows.push([into ? 'into' : 'from', species.id]);
					seen.push(species.id);
					if (seen.length === 8) break;
				}
			}
		}
		if (!this.negatedQuery) {
			const partial = normalized.replace(/^stone/, '');
			rows.push(...this.typedSearch.getMnmStones().filter(id => this.stoneQueryMatches(id, partial))
				.map(id => ['stone', id] as SearchRow));
		}
		return rows;
	}

	private searchIndex(query: string): SearchRow[] {
		const filterSuggestions = this.getFilterSuggestions(query);
		const filterQuery = this.normalizeFilterQuery(query);
		query = toID(query);

		this.exactMatch = false;
		let searchType: SearchType | '' = this.typedSearch?.searchType || '';

		// If searchType exists, we're searching mainly for results of that type.
		// We'll still search for results of other types, but those results
		// will only be used to filter results for that type.
		let searchTypeIndex = (searchType ? DexSearch.typeTable[searchType] : -1);

		/** searching for "Psychic type" will make the type come up over the move */
		let qFilterType: 'type' | '' = '';
		if (query.endsWith('type')) {
			if (query.slice(0, -4) in window.BattleTypeChart) {
				query = query.slice(0, -4);
				qFilterType = 'type';
			}
		}

		// i represents the location of the search index we're looking at
		let i = DexSearch.getClosest(query);
		this.exactMatch = BattleSearchIndex[i][0] === query || filterSuggestions.some(([type, id]) =>
			type === 'into' ? query === 'into' + id : type === 'from' ? query === id + 'into' :
			type === 'movecoverage' ? ['cov', 'coverage'].some(prefix => query === prefix + toID(id)) :
			type === 'pokefilter' ? [id, POKEMON_FILTERS[id].name, ...POKEMON_FILTERS[id].aliases]
				.some(name => toID(name) === query) :
			type === 'moveflag' ? [id, MOVE_PROPERTY_FILTERS[id].name, ...MOVE_PROPERTY_FILTERS[id].aliases]
				.some(name => toID(name) === query) :
			type === 'stone' ? filterQuery === id || filterQuery === 'stone' + id : filterQuery === type + id);

		// Even with output buffer buckets, we make multiple passes through
		// the search index. searchPasses is a queue of which pass we're on:
		// [passType, i, query]

		// By doing an alias pass after the normal pass, we ensure that
		// mid-word matches only display after start matches.
		let passType: SearchPassType | '' = '';
		/**
		 * pass types:
		 * * '': time to pop the next pass off the searchPasses queue
		 * * 'normal': start at i and stop when results no longer start with query
		 * * 'alias': like normal, but output aliases instead of non-alias results
		 * * 'fuzzy': start at i and stop when you have two results
		 * * 'exact': like normal, but stop at i
		 */
		type SearchPassType = 'normal' | 'alias' | 'fuzzy' | 'exact';
		/**
		 * [passType, i, query]
		 *
		 * i = index of BattleSearchIndex to start from
		 *
		 * By doing an alias pass after the normal pass, we ensure that
		 * mid-word matches only display after start matches.
		 */
		type SearchPass = [SearchPassType, number, string];
		let searchPasses: SearchPass[] = [['normal', i, query]];

		// For performance reasons, only do an alias pass if query is at
		// least 2 chars long
		if (query.length > 1) searchPasses.push(['alias', i, query]);

		// If the query matches an official alias in BattleAliases: These are
		// different from the aliases in the search index and are given
		// higher priority. We'll do a normal pass through the index with
		// the alias text before any other passes.
		let queryAlias;
		if (query in BattleAliases) {
			if (['sub', 'tr'].includes(query) || !toID(BattleAliases[query]).startsWith(query)) {
				queryAlias = toID(BattleAliases[query]);
				let aliasPassType: SearchPassType = (queryAlias === 'hiddenpower' ? 'exact' : 'normal');
				searchPasses.unshift([aliasPassType, DexSearch.getClosest(queryAlias), queryAlias]);
			}
			this.exactMatch = true;
		}

		// If there are no matches starting with query: Do a fuzzy match pass
		// Fuzzy matches will still be shown after alias matches
		if (!filterSuggestions.length && !this.exactMatch && BattleSearchIndex[i][0].substr(0, query.length) !== query) {
			// No results start with this. Do a fuzzy match pass.
			let matchLength = query.length - 1;
			if (!i) i++;
			while (matchLength &&
				BattleSearchIndex[i][0].substr(0, matchLength) !== query.substr(0, matchLength) &&
				BattleSearchIndex[i - 1][0].substr(0, matchLength) !== query.substr(0, matchLength)) {
				matchLength--;
			}
			let matchQuery = query.substr(0, matchLength);
			while (i >= 1 && BattleSearchIndex[i - 1][0].substr(0, matchLength) === matchQuery) i--;
			searchPasses.push(['fuzzy', i, '']);
		}

		// We split the output buffers into 8 buckets.
		// Bucket 0 is usually unused, and buckets 1-7 represent
		// pokemon, types, moves, etc (see typeTable).

		// When we're done, the buffers are concatenated together to form
		// our results, with each buffer getting its own header, unlike
		// multiple-pass results, which have no header.

		// Notes:
		// - if we have a searchType, that searchType's buffer will be on top
		let bufs: SearchRow[][] = [[], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], [], []];
		let seenInBuf: Record<string, boolean>[] = bufs.map(() => Object.create(null));
		let topbufIndex = -1;

		let count = 0;
		let nearMatch = false;

		/** [type, id, typeIndex] */
		let instafilter: [SearchType, ID, number] | null = null;
		let instafilterSort = [0, 1, 2, 5, 4, 3, 6, 7, 8];
		let illegal = this.typedSearch?.illegalReasons;

		// We aren't actually looping through the entirety of the searchIndex
		for (i = 0; i < BattleSearchIndex.length; i++) {
			if (!passType) {
				let searchPass = searchPasses.shift();
				if (!searchPass) break;
				passType = searchPass[0];
				i = searchPass[1];
				query = searchPass[2];
			}

			let entry = BattleSearchIndex[i];
			let id = entry[0];
			let type = entry[1];

			if (!id) break;

			if (passType === 'fuzzy') {
				// fuzzy match pass; stop after 2 results
				if (count >= 2) {
					passType = '';
					continue;
				}
				nearMatch = true;
			} else if (passType === 'exact') {
				// exact pass; stop after 1 result
				if (count >= 1) {
					passType = '';
					continue;
				}
			} else if (id.substr(0, query.length) !== query) {
				// regular pass, time to move onto our next match
				passType = '';
				continue;
			}

			if (entry.length > 2) {
				// alias entry
				if (passType !== 'alias') continue;
			} else {
				// normal entry
				if (passType === 'alias') continue;
			}

			let typeIndex = DexSearch.typeTable[type];

			// For performance, with a query length of 1, we only fill the first bucket
			if (query.length === 1 && typeIndex !== (searchType ? searchTypeIndex : 1)) continue;

			// For pokemon queries, accept types/tier/abilities/moves/eggroups as filters
			if (searchType === 'pokemon' && (typeIndex === 5 || typeIndex > 7)) continue;
			// For move queries, accept types/categories as filters
			if (searchType === 'move' && ((typeIndex !== 8 && typeIndex > 4) || typeIndex === 3)) continue;
			// For move queries in the teambuilder, don't accept pokemon as filters
			if (searchType === 'move' && illegal && typeIndex === 1) continue;
			// For ability/item queries, don't accept anything else as a filter
			if ((searchType === 'ability' || searchType === 'item') && typeIndex !== searchTypeIndex &&
				!(searchType === 'item' && type === 'move' &&
					Dex.getTeambuilderMods(this.typedSearch!.formatid).includes('fortemons'))) continue;
			// Query was a type name followed 'type'; only show types
			if (qFilterType === 'type' && typeIndex !== 2) continue;
			// hardcode cases of duplicate non-consecutive aliases
			if ((id === 'megax' || id === 'megay') && 'mega'.startsWith(query)) continue;

			let matchStart = 0;
			let matchEnd = 0;
			if (passType === 'alias') {
				// alias entry
				// [aliasid, type, originalid, matchStart, originalindex]
				matchStart = entry[3]!;
				let originalIndex = entry[2]!;
				if (matchStart) {
					matchEnd = matchStart + query.length;
					matchStart += (BattleSearchIndexOffset[originalIndex][matchStart] || '0').charCodeAt(0) - 48;
					matchEnd += (BattleSearchIndexOffset[originalIndex][matchEnd - 1] || '0').charCodeAt(0) - 48;
				}
				id = BattleSearchIndex[originalIndex][0];
			} else {
				matchEnd = query.length;
				if (matchEnd) matchEnd += (BattleSearchIndexOffset[i][matchEnd - 1] || '0').charCodeAt(0) - 48;
			}

			// some aliases are substrings
			if (queryAlias === id && query !== id) continue;

			if (searchType && searchTypeIndex !== typeIndex) {
				// This is a filter, set it as an instafilter candidate
				if (!instafilter || instafilterSort[typeIndex] < instafilterSort[instafilter[2]]) {
					instafilter = [type, id, typeIndex];
				}
			}

			// show types above Arceus formes
			if (topbufIndex < 0 && searchTypeIndex < 2 && passType === 'alias' && !bufs[1].length && bufs[2].length) {
				topbufIndex = 2;
			}

			if (illegal && typeIndex === searchTypeIndex) {
				// Always show illegal results under legal results.
				// This is done by putting legal results (and the type header)
				// in bucket 0, and illegal results in the searchType's bucket.
				// searchType buckets are always on top (but under bucket 0), so
				// illegal results will be seamlessly right under legal results.
				if (!bufs[typeIndex].length && !bufs[0].length) {
					bufs[0] = [['header', DexSearch.getTypeName(type)]];
				}
				if (!(id in illegal)) typeIndex = 0;
				// Move illegal pokemon to the bottom of the results
				if (id in illegal && searchTypeIndex === 1) {
					typeIndex = 8;
					if (!bufs[typeIndex].length) {
						bufs[typeIndex] = [['header', TL`Illegal Pokémon`]];
					}
				}
			} else {
				if (!bufs[typeIndex].length) {
					bufs[typeIndex] = [['header', DexSearch.getTypeName(type)]];
				}
			}

			// don't add duplicate results
			if (id in seenInBuf[typeIndex]) continue;
			seenInBuf[typeIndex][id] = true;

			bufs[typeIndex].push([type, id, matchStart, matchEnd]);

			count++;
		}

		const matchupRows = filterSuggestions.filter(row => row[0] === 'weak' || row[0] === 'resists');
		if (matchupRows.length) {
			if (!bufs[2].length) {
				bufs[2] = [['header', DexSearch.getTypeName('type')]];
				topbufIndex = 2;
			}
			bufs[2].push(...matchupRows);
		}
		const stoneRows = filterSuggestions.filter(row => row[0] === 'stone');
		const pokemonRows = filterSuggestions.filter(row => row[0] === 'pokefilter');
		let topbuf: SearchRow[] = pokemonRows.length ? [['header', TL`Filters`], ...pokemonRows] : [];
		if (stoneRows.length) topbuf.push(['header', TL`Mix and Mega Filters`], ...stoneRows);
		const propertyRows = filterSuggestions.filter(row => row[0] === 'moveflag');
		if (propertyRows.length) topbuf.push(['header', DexSearch.getTypeName('moveflag')], ...propertyRows);
		const crossRows = filterSuggestions.filter(row => row[0] === 'into' || row[0] === 'from');
		if (crossRows.length) topbuf.push(['header', this.getNicknameFilterHeader()], ...crossRows);
		const coverageRows = filterSuggestions.filter(row => row[0] === 'movecoverage');
		if (coverageRows.length) topbuf.push(['header', DexSearch.getTypeName('movecoverage')], ...coverageRows);
		topbuf.push(...filterSuggestions.filter(row => row[0] === 'html'));
		if (nearMatch) {
			topbuf = [['html', `<em>No exact match found. The closest matches alphabetically are:</em>`]];
		}
		if (topbufIndex >= 0) {
			topbuf = topbuf.concat(bufs[topbufIndex]);
			bufs[topbufIndex] = [];
		}
		if (searchTypeIndex >= 0) {
			topbuf = topbuf.concat(bufs[0]);
			topbuf = topbuf.concat(bufs[searchTypeIndex]);
			bufs[searchTypeIndex] = [];
			bufs[0] = [];
		}

		if (instafilter && count + filterSuggestions.length < 20) {
			// Result count is less than 20, so we can instafilter
			bufs.push(this.instafilter(searchType, instafilter[0], instafilter[1]));
		}

		this.results = Array.prototype.concat.apply(topbuf, bufs);
		return this.results;
	}
	private instafilter(searchType: SearchType | '', fType: SearchType, fId: ID): SearchRow[] {
		let buf: SearchRow[] = [];
		let illegalBuf: SearchRow[] = [];
		let illegal = this.typedSearch?.illegalReasons;
		if (searchType === 'pokemon') {
			switch (fType) {
			case 'type':
				let type = fId.charAt(0).toUpperCase() + fId.slice(1) as Dex.TypeName;
				const typeName = TL.type[type] || type;
				buf.push(['header', TL`${typeName}-type Pokémon`]);
				for (let id in BattlePokedex) {
					if (!BattlePokedex[id].types) continue;
					if (this.getTypes(this.dex.species.get(id)).includes(type)) {
						(illegal && id in illegal ? illegalBuf : buf).push(['pokemon', id as ID]);
					}
				}
				break;
			case 'ability':
				let ability = Dex.abilities.get(fId).name;
				const abilityName = TL(Dex.abilities.get(fId));
				buf.push(['header', TL`${abilityName} Pokémon`]);
				for (let id in BattlePokedex) {
					if (!BattlePokedex[id].abilities) continue;
					if (Object.values(this.getAbilities(this.dex.species.get(id))).includes(ability)) {
						(illegal && id in illegal ? illegalBuf : buf).push(['pokemon', id as ID]);
					}
				}
				break;
			}
		} else if (searchType === 'move') {
			switch (fType) {
			case 'type':
				let type = fId.charAt(0).toUpperCase() + fId.slice(1);
				const typeName = TL.type[type] || type;
				buf.push(['header', TL`${typeName}-type moves`]);
				for (let id in BattleMovedex) {
					if (BattleMovedex[id].type === type) {
						(illegal && id in illegal ? illegalBuf : buf).push(['move', id as ID]);
					}
				}
				break;
			case 'category':
				let category = fId.charAt(0).toUpperCase() + fId.slice(1);
				const categoryName = TL.tag[fId] || category;
				buf.push(['header', TL`${categoryName} moves`]);
				for (let id in BattleMovedex) {
					if (BattleMovedex[id].category === category) {
						(illegal && id in illegal ? illegalBuf : buf).push(['move', id as ID]);
					}
				}
				break;
			}
		}
		return [...buf, ...illegalBuf];
	}

	static getClosest(query: string) {
		// binary search through the index!
		let left = 0;
		let right = BattleSearchIndex.length - 1;
		while (right > left) {
			let mid = Math.floor((right - left) / 2 + left);
			if (BattleSearchIndex[mid][0] === query && (mid === 0 || BattleSearchIndex[mid - 1][0] !== query)) {
				// that's us
				return mid;
			} else if (BattleSearchIndex[mid][0] < query) {
				left = mid + 1;
			} else {
				right = mid - 1;
			}
		}
		if (left >= BattleSearchIndex.length - 1) left = BattleSearchIndex.length - 1;
		else if (BattleSearchIndex[left + 1][0] && BattleSearchIndex[left][0] < query) left++;
		if (left && BattleSearchIndex[left - 1][0] === query) left--;
		return left;
	}
}

abstract class BattleTypedSearch<T extends SearchType> {
	readonly formatid: ID;
	activeFilters: SearchFilter[] | null = null;
	private readonly baseStatsCache: { [id: string]: Readonly<Dex.StatsTable> } = Object.create(null);
	private previewItem = '';
	private previewCache: { [id: string]: Dex.Species } = Object.create(null);
	private mnmStones: ID[] | null = null;
	donors: { [id: string]: ID } = Object.create(null);
	team: Dex.PokemonSet[] | null = null;
	teamIndex = -1;
	moveSlot = -1;
	omEnabled = true;
	isMixAndMega() { return Dex.isMixAndMega(this.formatid); }
	getForteMoves(includeBanned = false): ID[] {
		if (!this.species || !Dex.getTeambuilderMods(this.formatid).includes('fortemons')) return [];
		const native = BattleMoveSearch.getNativePool(this.formatid, this.species);
		const restricted: string[] = Dex.getTeambuilderFormatData(this.formatid)?.restrictedMoves || [];
		const banned: string[] = Dex.getTeambuilderBannedMoves(this.formatid);
		return native.filter(id =>
			this.dex.moves.get(id).category !== 'Status' && (includeBanned || !restricted.includes(id) && !banned.includes(id)) &&
			!this.set?.moves.some(name => toID(name) === id) && !this.dex.items.get(id).exists);
	}

	getMnmBannedItems(): ID[] {
		if (!this.isMixAndMega()) return [];
		const banned: ID[] = window.BattleTeambuilderTable?.mnmBannedItems?.[this.formatid] || [];
		return banned.filter(id => !!Dex.getMixAndMegaForme(this.dex, this.dex.items.get(id)));
	}
	groupMnmItems(rows: SearchRow[]): SearchRow[] {
		const banned = this.getMnmBannedItems();
		const legalRows = rows.filter(row => !banned.includes(row[1] as ID));
		const bannedRows = rows.filter(row => banned.includes(row[1] as ID));
		return [...(legalRows.length ? [['header', DexSearch.getTypeName('stone')] as SearchRow, ...legalRows] : []),
			...(bannedRows.length ? [['header', TL`Banned Mix and Mega Items`] as SearchRow, ...bannedRows] : [])];
	}
	getMnmStones(): ID[] {
		if (!this.isMixAndMega()) return [];
		if (this.mnmStones) return this.mnmStones;
		this.mnmStones = Object.keys(window.BattleItems || {}).map(id => this.dex.items.get(id))
			.filter(item => item.exists && item.num >= 0 && item.gen <= this.dex.gen &&
				!!Dex.getMixAndMegaForme(this.dex, item))
			.sort((a, b) => a.name.localeCompare(b.name)).map(item => item.id);
		return this.mnmStones;
	}
	getPreviewSpecies(species: Dex.Species, filters?: SearchFilter[] | null) {
		const cross = Dex.isNicknameFormat(this.formatid);
		if (!this.isMixAndMega() && !cross) return species;
		const item = filters?.find(filter => filter[0] === 'stone')?.[1] || this.set?.item || '';
		const into = filters?.find(filter => filter[0] === 'into')?.[1] || this.set?.name || '';
		const from = filters?.find(filter => filter[0] === 'from')?.[1] || '';
		const key = item + '|' + into + '|' + from;
		if (this.previewItem !== key) {
			this.previewCache = Object.create(null);
			this.previewItem = key;
		}
		this.previewCache[species.id] ||= cross ? Dex.getTeambuilderSpecies(
			from ? this.dex.species.get(from) : species, this.formatid,
			{ ...this.set, name: from ? species.name : into }) : Dex.getMixAndMegaSpecies(species, this.formatid, item);
		return this.previewCache[species.id];
	}
	hasPreviewAbility(species: Dex.Species, name: string, filters?: SearchFilter[] | null): boolean {
		if (Dex.getTeambuilderFormatData(this.formatid)?.bannedAbilities.includes(toID(name))) return false;
		if (Object.values(this.getPreviewSpecies(species, filters).abilities).includes(name)) return true;
		if (Dex.getTeambuilderMods(this.formatid).includes('convergence')) {
			return Dex.getConvergenceDonors(species, this.formatid).some(donor => Object.values(donor.abilities).includes(name));
		}
		return false;
	}
	getTypes(species: Dex.Species, filters?: SearchFilter[] | null) {
		// Pokémon search lists candidates with their base typing. Their moves
		// have not been chosen yet, so Camomons typing belongs to the set preview.
		if (this.searchType === 'pokemon' && Dex.getTeambuilderMods(this.formatid).some(mod =>
			['camomons', 'camove'].includes(mod))) return species.types;
		return this.isMixAndMega() || Dex.isNicknameFormat(this.formatid) ? this.getPreviewSpecies(species, filters).types :
			Dex.getTeambuilderTypes(species, this.formatid, this.set);
	}
	getBaseStats(species: Dex.Species, filters = this.activeFilters) {
		if (this.isMixAndMega() || Dex.isNicknameFormat(this.formatid)) {
			return this.getPreviewSpecies(species, filters).baseStats;
		}
		if (this.formatid.endsWith('natureswap')) return species.baseStats;
		if (Dex.getTeambuilderMods(this.formatid).includes('tiershift')) {
			return Dex.getTeambuilderStats(species, this.formatid, this.set || undefined);
		}
		if (Dex.getTeambuilderMods(this.formatid).includes('godlygift')) {
			if (Dex.isGodlyGiftSpecies(species, this.formatid)) return species.baseStats;
			return Dex.getTeambuilderStats(species, this.formatid, this.set || undefined, this.team, this.teamIndex);
		}
		let stats = this.baseStatsCache[species.id];
		if (!stats) {
			stats = Dex.getTeambuilderStats(species, this.formatid, this.set || undefined, this.team, this.teamIndex);
			this.baseStatsCache[species.id] = stats;
		}
		return stats;
	}

	searchType: T;
	/**
	 * Dex for the mod/generation to search.
	 */
	dex: ModdedDex = Dex;
	/**
	 * Format is the first of two base filters. It constrains results to things
	 * legal in the format, and affects the default sort.
	 *
	 * This string specifically normalizes out generation number and the words
	 * "Doubles" and "Let's Go" from the name.
	 */
	format = '' as ID;
	/**
	 * `species` is the second of two base filters. It constrains results to
	 * things that species can use, and affects the default sort.
	 */
	species = '' as ID;
	/**
	 * `set` is a pseudo-base filter; it has minor effects on move sorting.
	 * (Abilities/items can affect what moves are sorted as usable.)
	 */
	set: Dex.PokemonSet | null = null;

	protected formatType: 'doubles' | 'bdsp' | 'bdspdoubles' | 'rs' | 'frlg' | 'bw1' | 'letsgo' | 'metronome' | 'natdex' |
		'nfe' | 'ssdlc1' | 'ssdlc1doubles' | 'predlc' | 'predlcdoubles' | 'svdlc1' | 'svdlc1doubles' | 'stadium' | 'lc' |
		'champions' | 'championsdoubles' | 'natdexchampions' | null = null;
	isDoubles = false;

	/**
	 * Cached copy of what the results list would be with only base filters
	 * (i.e. with an empty `query` and `filters`)
	 */
	baseResults: SearchRow[] | null = null;
	/**
	 * Cached copy of all results not in `baseResults` - mostly in case a user
	 * is wondering why a specific result isn't showing up.
	 */
	baseIllegalResults: SearchRow[] | null = null;
	illegalReasons: { [id: string]: string } | null = null;
	results: SearchRow[] | null = null;

	protected readonly sortRow: SearchRow | null = null;

	constructor(searchType: T, format = '' as ID, speciesOrSet: ID | Dex.PokemonSet = '' as ID) {
		this.formatid = format;
		this.searchType = searchType;

		this.baseResults = null;
		this.baseIllegalResults = null;

		if (format.startsWith('gen')) {
			const gen = (Number(format.charAt(3)) || 6);
			format = (format.slice(4) || 'customgame') as ID;
			this.dex = Dex.forGen(gen);
		} else if (!format) {
			this.dex = Dex;
		}

		if (format.startsWith('dlc1') && this.dex.gen === 8) {
			if (format.includes('doubles')) {
				this.formatType = 'ssdlc1doubles';
				this.isDoubles = true;
			} else {
				this.formatType = 'ssdlc1';
			}
			format = format.slice(4) as ID;
		}
		if (format.startsWith('predlc')) {
			if (format.includes('doubles')) {
				this.formatType = 'predlcdoubles';
				this.isDoubles = true;
			} else {
				this.formatType = 'predlc';
			}
			format = format.slice(6) as ID;
		}
		if (format.startsWith('dlc1') && this.dex.gen === 9) {
			if (format.includes('doubles')) {
				this.formatType = 'svdlc1doubles';
				this.isDoubles = true;
			} else {
				this.formatType = 'svdlc1';
			}
			format = format.slice(4) as ID;
		}
		if (format.startsWith('stadium')) {
			this.formatType = 'stadium';
			format = format.slice(7) as ID;
			if (!format) format = 'ou' as ID;
		}
		if (format.includes('champions')) {
			this.formatType = 'champions';
			this.dex = Dex.mod('champions' as ID);
			format = format.slice(9) as ID;
			if (format.includes('doubles') || format.startsWith('vgc')) {
				this.formatType = 'championsdoubles';
				this.isDoubles = true;
			}
			// we don't have Champions tables for VGC/BSS yet, so we're using Ubers for now
			// also makes it so we don't override formatType later
			if (format.startsWith('vgc') || format.startsWith('bss')) format = 'ubers' as ID;
		}
		if (format.startsWith('vgc')) {
			this.formatType = 'doubles';
			this.isDoubles = true;
		}
		if (format === 'vgc2020') {
			this.formatType = 'ssdlc1doubles';
		}
		if (format.startsWith('vgc2023')) {
			this.formatType = format.endsWith('rege') ? 'svdlc1doubles' : 'predlcdoubles';
		}
		if (format.includes('bdsp')) {
			if (format.includes('doubles')) {
				this.formatType = 'bdspdoubles';
				this.isDoubles = true;
			} else {
				this.formatType = 'bdsp';
			}
			format = format.slice(4) as ID;
			this.dex = Dex.mod('gen8bdsp' as ID);
		}
		if (format.includes('bw1')) {
			this.formatType = 'bw1';
			this.dex = Dex.mod('gen5bw1' as ID);
		}
		if (format.includes('adv200')) {
			this.formatType = 'rs';
			this.dex = Dex.mod('gen3rs' as ID);
		}
		if (format.includes('frlg')) {
			this.formatType = 'frlg';
			this.dex = Dex.mod('gen3frlg' as ID);
			format = format.slice(4) as ID;
		}
		if (format === 'partnersincrime') this.formatType = 'doubles';
		if (format.startsWith('ffa') || format === 'freeforall') this.formatType = 'doubles';
		if (format.includes('letsgo')) {
			this.formatType = 'letsgo';
			this.dex = Dex.mod('gen7letsgo' as ID);
		}
		if (format.includes('nationaldex') || format.startsWith('nd') || format.includes('natdex')) {
			format = (format.startsWith('nd') ? format.slice(2) :
				format.includes('natdex') ? format.slice(6) : format.slice(11)) as ID;
			this.formatType = this.formatType?.includes('champions') ? 'natdexchampions' : 'natdex';
			if (!format) format = 'ou' as ID;
			this.isDoubles = format.includes('doubles');
		}
		if (format.includes('doubles') && this.dex.gen > 4 && !this.formatType) {
			this.formatType = 'doubles';
			this.isDoubles = true;
		}
		if (this.formatType === 'letsgo') format = format.slice(6) as ID;
		if (format.includes('metronome')) {
			this.formatType = 'metronome';
		}
		if (format.endsWith('nfe')) {
			format = format.slice(3) as ID;
			this.formatType = 'nfe';
			if (!format) format = 'ou' as ID;
		}
		if ((format.endsWith('lc') || format.startsWith('lc')) && format !== 'caplc' && !this.formatType) {
			this.formatType = 'lc';
		}
		if (format.endsWith('draft')) {
			format = (this.formatType?.includes('champions') ? 'ag' : format.slice(0, -5)) as ID;
			if (!format) format = 'anythinggoes' as ID;
		}
		this.format = format;

		this.species = '' as ID;
		this.set = null;
		if (typeof speciesOrSet === 'string') {
			if (speciesOrSet) this.species = speciesOrSet;
		} else {
			this.set = speciesOrSet;
			this.species = toID(this.set.species);
		}
		// if (!searchType || !this.set) return;
	}
	prepareFilters(filters: SearchFilter[] | null) {}
	getResults(filters?: SearchFilter[] | null, sortCol?: string | null, reverseSort?: boolean): SearchRow[] {
		this.prepareFilters(filters || null);
		this.activeFilters = filters || null;
		if (sortCol === 'type') {
			return [this.sortRow!, ...BattleTypeSearch.prototype.getDefaultResults.call(this, reverseSort)];
		} else if (sortCol === 'category') {
			return [this.sortRow!, ...BattleCategorySearch.prototype.getDefaultResults.call(this, reverseSort)];
		} else if (sortCol === 'ability') {
			return [this.sortRow!, ...BattleAbilitySearch.prototype.getDefaultResults.call(this, reverseSort)];
		}

		if (!this.baseResults) {
			this.baseResults = this.getBaseResults();
		}

		if (!this.baseIllegalResults) {
			const legalityFilter: { [id: string]: 1 } = {};
			for (const [resultType, value] of this.baseResults) {
				if (resultType === this.searchType) legalityFilter[value] = 1;
			}
			this.baseIllegalResults = [];
			this.illegalReasons = {};

			for (const id in this.getTable()) {
				if (!(id in legalityFilter)) {
					this.baseIllegalResults.push([this.searchType, id as ID]);
					this.illegalReasons[id] = 'Illegal';
				}
			}
		}

		let results: SearchRow[];
		let illegalResults: SearchRow[] | null;

		if (filters) {
			results = [];
			illegalResults = [];
			for (const result of this.baseResults) {
				if (this.filter(result, filters)) {
					if (results.length && result[0] === 'header' && results[results.length - 1][0] === 'header') {
						results[results.length - 1] = result;
					} else {
						results.push(result);
					}
				}
			}
			if (results.length && results[results.length - 1][0] === 'header') {
				results.pop();
			}
			for (const result of this.baseIllegalResults) {
				if (this.filter(result, filters)) {
					illegalResults.push(result);
				}
			}
		} else {
			results = [...this.baseResults];
			illegalResults = null;
		}
		if (this.defaultFilter) {
			results = this.defaultFilter(results);
		}

		if (sortCol) {
			results = results.filter(([rowType]) => rowType === this.searchType);
			results = this.sort(results, sortCol, reverseSort);
			if (illegalResults) {
				illegalResults = illegalResults.filter(([rowType]) => rowType === this.searchType);
				illegalResults = this.sort(illegalResults, sortCol, reverseSort);
			}
		}

		if (this.sortRow) {
			results = [this.sortRow, ...results];
		}
		if (illegalResults?.length) {
			results = [...results, ['header', TL`Illegal results`], ...illegalResults];
		}
		return results;
	}
	protected getLearnsetTable() {
		// Doubles tables share learnsets with their singles counterparts
		const key = this.getTableKey().replace(/doubles$/, '');
		// Only some tables have their own learnsets
		return BattleTeambuilderTable[key]?.learnsets ? BattleTeambuilderTable[key] : BattleTeambuilderTable;
	}
	protected getTableKey() {
		const gen = this.dex.gen;
		switch (this.formatType) {
		case 'doubles': return `gen${gen}doubles`;
		case 'letsgo': return 'gen7letsgo';
		case 'bdsp': return 'gen8bdsp';
		case 'bdspdoubles': return 'gen8bdspdoubles';
		case 'bw1': return 'gen5bw1';
		case 'rs': return 'gen3rs';
		case 'frlg': return 'gen3frlg';
		case 'nfe': return `gen${gen}nfe`;
		case 'lc': return `gen${gen}lc`;
		case 'ssdlc1': return 'gen8dlc1';
		case 'ssdlc1doubles': return 'gen8dlc1doubles';
		case 'predlc': return 'gen9predlc';
		case 'predlcdoubles': return 'gen9predlcdoubles';
		case 'svdlc1': return 'gen9dlc1';
		case 'svdlc1doubles': return 'gen9dlc1doubles';
		case 'natdex': return `gen${gen}natdex`;
		case 'metronome': return `gen${gen}metronome`;
		case 'stadium': return `gen${gen}stadium${gen > 1 ? gen : ''}`;
		case 'champions': return 'champions';
		case 'championsdoubles': return 'championsdoubles';
		case 'natdexchampions': return 'natdexchampions';
		default: return `gen${gen}`;
		}
	}
	protected firstLearnsetid(speciesid: ID) {
		const table = this.getLearnsetTable();
		if (speciesid in table.learnsets) return speciesid;
		const species = this.dex.species.get(speciesid);
		if (!species.exists) return '' as ID;

		let baseLearnsetid = toID(species.baseSpecies);
		if (typeof species.battleOnly === 'string' && species.battleOnly !== species.baseSpecies) {
			baseLearnsetid = toID(species.battleOnly);
		}
		if (baseLearnsetid in table.learnsets) return baseLearnsetid;
		return '' as ID;
	}
	protected nextLearnsetid(learnsetid: ID, speciesid: ID, checkingMoves = false) {
		if (learnsetid === 'lycanrocdusk' || (speciesid === 'rockruff' && learnsetid === 'rockruff')) {
			return 'rockruffdusk' as ID;
		}
		const lsetSpecies = this.dex.species.get(learnsetid);
		if (!lsetSpecies.exists) return '' as ID;

		if (lsetSpecies.id === 'gastrodoneast') return 'gastrodon' as ID;
		if (lsetSpecies.id === 'pumpkaboosuper') return 'pumpkaboo' as ID;
		if (lsetSpecies.id === 'sinisteaantique') return 'sinistea' as ID;
		if (lsetSpecies.id === 'tatsugiristretchy') return 'tatsugiri' as ID;

		const next = lsetSpecies.battleOnly || lsetSpecies.changesFrom || lsetSpecies.prevo;
		if (next) return toID(next);

		if (checkingMoves && !lsetSpecies.prevo && lsetSpecies.baseSpecies &&
			this.dex.species.get(lsetSpecies.baseSpecies).prevo) {
			let baseEvo = this.dex.species.get(lsetSpecies.baseSpecies);
			while (baseEvo.prevo) {
				baseEvo = this.dex.species.get(baseEvo.prevo);
			}
			return toID(baseEvo);
		}

		return '' as ID;
	}
	private convergencePools: { [key: string]: { [move: string]: boolean } } = Object.create(null);
	private providerPools: { [species: string]: ID[] } = Object.create(null);
	private providerPoolKey = '';
	protected canLearn(speciesid: ID, moveid: ID, filters = this.activeFilters): boolean {
		const mods = this.omEnabled ? Dex.getTeambuilderMods(this.formatid) : [];
		if (mods.length && Dex.getTeambuilderBannedMoves(this.formatid).includes(moveid)) return false;
		if (Dex.isNicknameFormat(this.formatid)) {
			const from = filters?.find(filter => filter[0] === 'from')?.[1];
			const base = this.dex.species.get(from || speciesid);
			const name = from ? this.dex.species.get(speciesid).name :
				filters?.find(filter => filter[0] === 'into')?.[1] || this.set?.name;
			const donor = Dex.getTeambuilderDonor(base, this.formatid, name);
			if (donor || from) {
				const native = BattleMoveSearch.getNativePool(this.formatid, base.id).includes(moveid);
				if (donor && mods.includes('inheritance')) {
					return BattleMoveSearch.getNativePool(this.formatid, donor.id).includes(moveid);
				}
				if (donor && mods.includes('crossevolution')) {
					return native || BattleMoveSearch.getNativePool(this.formatid, donor.id).includes(moveid);
				}
				return native;
			}
		}
		if (this.canLearnNative(speciesid, moveid)) return true;
		if (mods.includes('convergence')) {
			if (this.canLearnNative(speciesid, 'sketch' as ID)) {
				return BattleMoveSearch.getNativePool(this.formatid, speciesid).includes(moveid);
			}
			let species = this.dex.species.get(speciesid);
			if (species.isMega || species.isPrimal) species = this.dex.species.get(species.baseSpecies);
			const key = species.types.slice().sort().join('/');
			if (!this.convergencePools[key]) {
				const pool: { [move: string]: boolean } = Object.create(null);
				for (const donor of Dex.getConvergenceDonors(species, this.formatid)) {
					for (const id of BattleMoveSearch.getNativePool(this.formatid, donor.id)) pool[id] = true;
				}
				this.convergencePools[key] = pool;
			}
			return !!this.convergencePools[key][moveid];
		}
		if (mods.some(mod => ['alphabetcup', 'camove', 'typemons', 'crossevolution', 'stabmons'].includes(mod))) {
			const key = JSON.stringify([this.set?.name, this.set?.moves, this.team]);
			if (key !== this.providerPoolKey) {
				this.providerPoolKey = key;
				this.providerPools = Object.create(null);
			}
			if (!this.providerPools[speciesid]) {
				const search = new BattleMoveSearch('move', this.formatid, {
					...this.set, species: speciesid, moves: this.set?.moves || [],
				});
				search.team = this.team;
				this.providerPools[speciesid] = search.getBaseResults().filter(row => row[0] === 'move').map(row => row[1] as ID);
			}
			return this.providerPools[speciesid].includes(moveid);
		}
		return false;
	}
	private canLearnNative(speciesid: ID, moveid: ID): boolean {
		const move = this.dex.moves.get(moveid);
		if (this.formatType?.includes('natdex') && move.isNonstandard &&
			move.isNonstandard !== 'Past' && move.isNonstandard !== 'Unobtainable') {
			return false;
		}
		const gen = this.dex.gen;
		let genChar = `${gen}`;
		if (
			this.format.startsWith('vgc') ||
			this.format.startsWith('bss') ||
			this.format.startsWith('battlespot') ||
			this.format.startsWith('battlestadium') ||
			this.format.startsWith('battlefestival') ||
			(this.dex.gen === 9 && !this.formatType?.includes('natdex'))
		) {
			if (gen === 9) {
				genChar = 'a';
			} else if (gen === 8) {
				genChar = 'g';
			} else if (gen === 7) {
				genChar = 'q';
			} else if (gen === 6) {
				genChar = 'p';
			}
		}
		let learnsetid = this.firstLearnsetid(speciesid);
		const table = this.getLearnsetTable();
		while (learnsetid) {
			let learnset = table.learnsets[learnsetid];
			const eggMovesOnly = this.eggMovesOnly(learnsetid, speciesid);
			if (learnset && (moveid in learnset) && (!this.format.startsWith('tradebacks') ? learnset[moveid].includes(genChar) :
				learnset[moveid].includes(genChar) || (learnset[moveid].includes(`${gen + 1}`) && move.gen === gen)) &&
				(!eggMovesOnly || (learnset[moveid].includes('e') && this.dex.gen === 9))
			) {
				return true;
			}
			learnsetid = this.nextLearnsetid(learnsetid, speciesid, true);
		}
		return false;
	}
	getTier(pokemon: Dex.Species) {
		if (this.formatType === 'metronome') {
			return pokemon.num >= 0 ? String(pokemon.num) : pokemon.tier;
		}
		let table = window.BattleTeambuilderTable;
		const tableKey = this.getTableKey();
		if (table?.[tableKey]) {
			table = table[tableKey];
		}
		if (!table) return pokemon.tier;

		let id = pokemon.id;
		if (id in table.overrideTier) {
			return table.overrideTier[id];
		}
		if (id.endsWith('totem') && id.slice(0, -5) in table.overrideTier) {
			return table.overrideTier[id.slice(0, -5)];
		}
		id = toID(pokemon.baseSpecies);
		if (id in table.overrideTier) {
			return table.overrideTier[id];
		}

		return pokemon.tier;
	}
	eggMovesOnly(child: ID, father: ID) {
		if (this.dex.species.get(child).baseSpecies === this.dex.species.get(father).baseSpecies) return false;
		const baseSpecies = father;
		while (father) {
			if (child === father) return false;
			father = this.nextLearnsetid(father, baseSpecies);
		}
		return true;
	}
	abstract getTable(): { [id: string]: any };
	abstract getDefaultResults(): SearchRow[];
	abstract getBaseResults(): SearchRow[];
	abstract filter(input: SearchRow, filters: string[][]): boolean;
	defaultFilter?(input: SearchRow[]): SearchRow[];
	abstract sort(input: SearchRow[], sortCol: string, reverseSort?: boolean): SearchRow[];
}

class BattlePokemonSearch extends BattleTypedSearch<'pokemon'> {
	private mnmStoneActive = false;
	private pokemonFilterCache: { [key: string]: boolean } = Object.create(null);
	private pokemonFilterContext = '';
	private utilityMoves: { [id: string]: ID[] } = Object.create(null);
	private bannedPokemon: ID[] | null = null;

	override prepareFilters(filters: SearchFilter[] | null) {
		const context = JSON.stringify([this.set, this.team,
			filters?.filter(([type]) => ['into', 'from', 'stone'].includes(type))]);
		if (context !== this.pokemonFilterContext) {
			this.pokemonFilterContext = context;
			this.pokemonFilterCache = Object.create(null);
		}
		const active = this.isMixAndMega() && !!filters?.some(([type]) => type === 'stone');
		if (active === this.mnmStoneActive) return;
		this.mnmStoneActive = active;
		this.baseResults = null;
		this.baseIllegalResults = null;
		this.illegalReasons = null;
	}

	override sortRow: SearchRow = ['sortpokemon', ''];
	getTable() {
		return BattlePokedex;
	}
	getDefaultResults(): SearchRow[] {
		const genHeader = (num: string) => TL`Generation ${num}`;
		let results: SearchRow[] = [];
		for (let id in BattlePokedex) {
			switch (id) {
			case 'bulbasaur':
				results.push(['header', genHeader('1')]);
				break;
			case 'chikorita':
				results.push(['header', genHeader('2')]);
				break;
			case 'treecko':
				results.push(['header', genHeader('3')]);
				break;
			case 'turtwig':
				results.push(['header', genHeader('4')]);
				break;
			case 'victini':
				results.push(['header', genHeader('5')]);
				break;
			case 'chespin':
				results.push(['header', genHeader('6')]);
				break;
			case 'rowlet':
				results.push(['header', genHeader('7')]);
				break;
			case 'grookey':
				results.push(['header', genHeader('8')]);
				break;
			case 'sprigatito':
				results.push(['header', genHeader('9')]);
				break;
			case 'missingno':
				results.push(['header', TL`Glitch`]);
				break;
			case 'syclar':
				results.push(['header', "CAP"]);
				break;
			case 'pikachucosplay':
				continue;
			}
			results.push(['pokemon', id as ID]);
		}
		return results;
	}
	getBaseResults(): SearchRow[] {
		const format = this.format;
		if (!format) return this.getDefaultResults();
		const isVGCOrBS = format.startsWith('battlespot') || format.startsWith('bss') ||
			format.startsWith('battlestadium') || format.startsWith('vgc');
		const isHackmons = format.includes('hackmons') || format.endsWith('bh');
		let isDoublesOrBS = isVGCOrBS || this.formatType?.includes('doubles');
		const dex = this.dex;

		let table = BattleTeambuilderTable;
		if ((format.endsWith('cap') || format.endsWith('caplc')) && dex.gen < 9) {
			table = table[`gen${dex.gen}`];
		} else if (isVGCOrBS) {
			table = table[`gen${dex.gen}vgc`];
		} else if (dex.gen === 9 && isHackmons && !this.formatType) {
			table = table['bh'];
		} else if (
			table[`gen${dex.gen}doubles`] && dex.gen > 4 &&
			this.formatType !== 'letsgo' && this.formatType !== 'bdspdoubles' &&
			this.formatType !== 'ssdlc1doubles' && this.formatType !== 'predlcdoubles' &&
			this.formatType !== 'svdlc1doubles' && !this.formatType?.includes('champions') &&
			!this.formatType?.includes('natdex') &&
			(
				format.includes('doubles') || format.includes('triples') ||
				format === 'freeforall' || format.startsWith('ffa') ||
				format === 'partnersincrime'
			)
		) {
			table = table[`gen${dex.gen}doubles`];
			isDoublesOrBS = true;
		} else if (dex.gen < 9 && !this.formatType) {
			table = table[`gen${dex.gen}`];
		} else if (this.formatType) {
			table = table[this.getTableKey()];
		}

		if (!table.tierSet) {
			table.tierSet = table.tiers.map((r: any) => {
				if (typeof r === 'string') return ['pokemon', r];
				return [r[0], r[1]];
			});
			table.tiers = null;
		}
		let tierSet: SearchRow[] = table.tierSet;
		let slices: { [k: string]: number } = table.formatSlices;
		if (
			format === 'ubers' || format === 'uber' || format === 'ubersuu' ||
			format === '4v4doublesuu' || format === 'nationaldexdoubles'
		) {
			tierSet = tierSet.slice(slices.Uber);
		} else if (isVGCOrBS || (isHackmons && dex.gen === 9 && !this.formatType)) {
			if (format.endsWith('series13') || format.endsWith('regj') || isHackmons) {
				// Show Mythicals
			} else if (
				format === 'vgc2010' || format === 'vgc2016' || format.startsWith('vgc2019') ||
				format === 'vgc2022' || format.endsWith('regg') || format.endsWith('regi')
			) {
				tierSet = tierSet.slice(slices["Restricted"]);
			} else {
				tierSet = tierSet.slice(slices.Regular);
			}

			// Remove DLC Pokemon from Pre-DLC formats
			if (this.formatType?.includes('dlc')) {
				tierSet = tierSet.filter(([type, id]) => {
					return !['Unreleased', 'Illegal'].includes(this.getTier(this.dex.species.get(id)));
				});
			}

			if (format.endsWith('regh')) {
				tierSet = tierSet.filter(([type, id]) => {
					const tags = this.dex.species.get(this.dex.species.get(id).baseSpecies).tags;
					return !tags.includes('Sub-Legendary') && !tags.includes('Paradox') &&
						// The game does not classify these as Paradox Pokemon (Booster Energy can be knocked off)
						!['gougingfire', 'ironboulder', 'ironcrown', 'ragingbolt'].includes(id);
				});
			}
		} else if (format === 'ou') tierSet = tierSet.slice(slices.OU);
		else if (format === 'uubl') tierSet = tierSet.slice(slices.UUBL);
		else if (format === 'uu') tierSet = tierSet.slice(slices.UU);
		else if (format === 'ru') tierSet = tierSet.slice(slices.RU || slices.UU);
		else if (format === 'nu') tierSet = tierSet.slice(slices.NU);
		else if (format === 'pu') tierSet = tierSet.slice(slices.PU);
		else if (format === 'zu') tierSet = tierSet.slice(slices.ZU);
		else if (
			format === 'lc' || format === 'lcuu' || format.startsWith('lc') || (format !== 'caplc' && format.endsWith('lc'))
		) tierSet = tierSet.slice(slices.LC);
		else if (format === 'cap' || format.endsWith('cap')) {
			tierSet = tierSet.slice(0, slices.AG || slices.Uber).concat(tierSet.slice(slices.OU));
		} else if (format === 'caplc') {
			tierSet = tierSet.slice(slices['CAP LC'], slices.AG || slices.Uber).concat(tierSet.slice(slices.LC));
		} else if (format === 'anythinggoes' || format.endsWith('ag') || format.startsWith('ag')) {
			tierSet = tierSet.slice(slices.AG);
		} else if (isHackmons && (dex.gen < 9 || this.formatType === 'natdex')) {
			tierSet = tierSet.slice(slices.AG || slices.Uber);
		} else if (format === 'monotype' || format.startsWith('monothreat')) tierSet = tierSet.slice(slices.Uber);
		else if (format === 'doublesubers') tierSet = tierSet.slice(slices.DUber);
		else if (format === 'doublesou' && dex.gen > 4) tierSet = tierSet.slice(slices.DOU);
		else if (format === 'doublesuu') tierSet = tierSet.slice(slices.DUU);
		else if (format === 'doublesnu') tierSet = tierSet.slice(slices.DNU || slices.DUU);
		else if (this.formatType?.startsWith('bdsp') || this.formatType === 'letsgo' || this.formatType === 'stadium') {
			tierSet = tierSet.slice(slices.Uber);
		} else if (this.formatType === 'rs' || this.formatType === 'frlg') {
			tierSet = tierSet.slice(slices.Regular);
		} else if (!isDoublesOrBS) {
			tierSet = [
				...tierSet.slice(slices.OU, slices.UU),
				...tierSet.slice(slices.AG, slices.Uber),
				...tierSet.slice(slices.Uber, slices.OU),
				...tierSet.slice(slices.UU),
			];
		} else {
			tierSet = [
				...tierSet.slice(slices.DOU, slices.DUU),
				...tierSet.slice(slices.DUber, slices.DOU),
				...tierSet.slice(slices.DUU),
			];
		}
		const customBanlists = [
			'1v1', '2v2doubles', 'lcuu', 'freeforall', 'ubersuu', 'almostanyability', 'balancedhackmons', 'godlygift', 'mixandmega', 'sharedpower', 'stabmons',
			'12switch', '350cup', 'alphabetcup', 'badnboosted', 'battlefields', 'biomechmons', 'camomons', 'categoryswap', 'categoryswap',
			'convergence', 'crossevolution', 'categoryswap', 'ferventimpersonation', 'foresighters', 'formemons', 'fortemons', 'franticfusions',
			'fullpotential', 'inheritance', 'inverse', 'natureswap', 'partnersincrime', 'passiveaggressive', 'pokebilities',
			'pokemoves', 'relayrace', 'revelationmons', 'sharingiscaring', 'teradonation', 'teraoverride', 'thecardgame',
			'thelosersgame', 'trademarked', 'triples', 'typesplit', 'voltturnmayhem', 'flipped', 'monotype', 'stabmonsmixandmega',
			'aaa', 'bh', 'doubles', // natdex abbreviations
			'tiershift', 'linked', '4v4doublesuu', 'pokebilitiesaaa',
		];
		if (dex.gen >= 6) {
			if (customBanlists.includes(format) && table.metagameBans?.[format]) {
				tierSet = tierSet.filter(([type, id]) => {
					if (id in table.metagameBans[format]) return false;
					if (!this.formatType && dex.gen === 9 &&
						'miraidon' in table.metagameBans[format] &&
						'calyrexshadow' in table.metagameBans[format] &&
						type === 'header' && id === 'AG'
					) return false;
					if (!this.formatType && dex.gen === 8 &&
						'zacian' in table.metagameBans[format] &&
						'zaciancrowned' in table.metagameBans[format] &&
						type === 'header' && id === 'AG'
					) return false;
					if ((dex.gen === 7 || dex.gen === 6) &&
						(id === 'AG' || id === 'rayquazamega') &&
						'megarayquazaclause' in table.metagameBans[format]
					) return false;
					return true;
				});
			}
			if ((format === 'doubles' || format === 'monotype') && this.formatType === 'natdex' && table.metagameBans?.[format]) {
				tierSet = tierSet.filter(([type, id]) => {
					if (id in table.metagameBans[format]) return false;
					if ('miraidon' in table.metagameBans[format] && 'calyrexshadow' in table.metagameBans[format] &&
						type === 'header' && id === 'AG') return false;
					return true;
				});
			}
		}
		if (format === '35pokes' && table.metagameBans?.nationaldex35pokes) {
			tierSet = tierSet.filter(([type, id]) => {
				if (id in table.metagameBans.nationaldex35pokes) return true;
				return false;
			});
		}
		if (dex.gen >= 5) {
			if (this.formatType !== 'natdex' &&
				(format === 'monotype' || format.startsWith('monothreat')) && table.metagameBans?.monotype) {
				tierSet = tierSet.filter(([type, id]) => {
					if (id in table.metagameBans.monotype) return false;
					return true;
				});
			}
		}

		// Filter out Gmax Pokemon from standard tier selection
		if (!(/^(battlestadium|vgc|doublesubers)/g.test(format) || (format === 'doubles' && this.formatType === 'natdex'))) {
			tierSet = tierSet.filter(([type, id]) => {
				if (type === 'header' && id === 'DUber by technicality') return false;
				if (type === 'header' && id === 'Uber by technicality') return false;
				if (type === 'header' && id === 'AG by technicality') return false;
				if (type === 'pokemon') return !id.endsWith('gmax');
				return true;
			});
		}

		if (this.mnmStoneActive) {
			const restricted = Dex.getTeambuilderFormatData(this.formatid)?.restrictedSpecies || [];
			tierSet = tierSet.filter(([type, id]) => {
				if (type !== 'pokemon') return true;
				const species = this.dex.species.get(id);
				// The held filter item cannot coexist with an item-locked forme,
				// and temporary battle states cannot be selected as the base.
				return !restricted.includes(id) && !species.isMega && !species.isPrimal &&
					!species.requiredItems.length && !species.battleOnly;
			});
		}
		return tierSet;
	}
	private matchesPokemonFilter(species: Dex.Species, id: string, context: SearchFilter[]): boolean {
		// Real Bulk changes defensive sorting without narrowing the species pool.
		if (id === 'realbulk') return true;
		if (id === 'mega') return !!species.isMega;
		if (id === 'fe') return !species.evos?.length;
		if (id === 'restricted') {
			const restricted: string[] = BattleTeambuilderTable.restrictedPokemon?.[Dex.getTeambuilderFormatKey(this.formatid)] ||
				Dex.getTeambuilderFormatData(this.formatid)?.restrictedSpecies || [];
			return restricted.includes(species.id);
		}
		if (id === 'banned') {
			if (!this.bannedPokemon) {
				const format = Dex.formats.get(this.formatid);
				const prefix = `gen${this.dex.gen}${format.isChampions ? 'champions' : ''}${format.isNatDex ? 'nationaldex' : ''}`;
				const available = new BattlePokemonSearch('pokemon', `${prefix}anythinggoes` as ID)
					.getBaseResults().filter(row => row[0] === 'pokemon').map(row => row[1] as ID);
				const declared = Dex.getTeambuilderFormatData(this.formatid)?.bannedSpecies;
				const legal = new BattlePokemonSearch('pokemon', this.formatid)
					.getBaseResults().filter(row => row[0] === 'pokemon').map(row => row[1]);
				this.bannedPokemon = available.filter(speciesid =>
					declared ? declared.includes(speciesid) : !legal.includes(speciesid));
			}
			return this.bannedPokemon.includes(species.id);
		}
		if (POKEMON_GROUPS[id]) return POKEMON_GROUPS[id].includes(toID(species.baseSpecies || species.name));
		if (id.startsWith('stage')) {
			let stage = 1;
			let current = species;
			const seen = [species.id];
			while (current.prevo && stage < 4) {
				current = this.dex.species.get(current.prevo);
				if (!current.exists || seen.includes(current.id)) return false;
				seen.push(current.id);
				stage++;
			}
			return stage === Number(id.slice(-1));
		}
		const donorContext = context.filter(([type]) => ['into', 'from', 'stone'].includes(type))
			.map(row => row.join(':')).join('|');
		const key = `${id}|${species.id}|${donorContext}`;
		if (key in this.pokemonFilterCache) return this.pokemonFilterCache[key];
		if (!this.utilityMoves[id]) {
			this.utilityMoves[id] = POKEMON_UTILITY_MOVES[id]?.map(toID) || Object.keys(BattleMovedex).filter(moveid => {
				const move = this.dex.moves.get(moveid);
				if (!move.exists || move.gen > this.dex.gen) return false;
				if (id === 'priority') return move.category !== 'Status' && move.id !== 'bide' && move.priority > 0;
				if (id === 'phaze') return !!move.filterData.forceSwitch ||
					['roar', 'whirlwind', 'dragontail', 'circlethrow'].includes(moveid);
				if (id === 'selfko') return !!move.filterData.selfdestruct ||
					['explosion', 'selfdestruct', 'mistyexplosion', 'memento', 'finalgambit', 'healingwish', 'lunardance'].includes(moveid);
				return false;
			}).map(toID);
		}
		const matches = this.utilityMoves[id].some(moveid => this.canLearn(species.id, moveid, context));
		this.pokemonFilterCache[key] = matches;
		return matches;
	}

	filter(row: SearchRow, filters: string[][], context = filters) {
		if (!filters || row[0] !== 'pokemon') return true;
		const species = this.dex.species.get(row[1]);
		if (!species.exists) return false;
		for (const [rawType, value] of filters) {
			const negated = rawType.startsWith('!');
			const type = negated ? rawType.slice(1) : rawType;
			let matches: boolean;
			switch (type) {
			case 'or': matches = readSearchOr(value).some(branch => this.filter(row, [branch], context)); break;
			case 'pokefilter': matches = this.matchesPokemonFilter(species, value, context as SearchFilter[]); break;
			case 'into': matches = !!Dex.getTeambuilderDonor(species, this.formatid, value); break;
			case 'from': matches = !!Dex.getTeambuilderDonor(this.dex.species.get(value), this.formatid, species.name); break;
			case 'type': matches = this.getTypes(species, context as SearchFilter[]).includes(value as Dex.TypeName); break;
			case 'egggroup': matches = species.eggGroups.includes(value); break;
			case 'tier': matches = this.getTier(species) === value; break;
			case 'ability':
				matches = this.hasPreviewAbility(species, value, context as SearchFilter[]);
				break;
			case 'move': matches = this.canLearn(species.id, value as ID, context as SearchFilter[]); break;
			case 'weak': case 'resists': {
				// Type-chart matchups only: abilities, items, and battle state are not assumed.
				let effectiveness = 1;
				const types = this.getTypes(species, context as SearchFilter[]);
				if (!types.length) return false;
				for (const defenderType of types) {
					const matchup = Dex.getTeambuilderTypeMatchup(value, defenderType, this.formatid);
					effectiveness *= matchup === 3 ? 0 : matchup === 1 ? 2 : matchup === 2 ? 0.5 : 1;
				}
				matches = type === 'weak' ? effectiveness > 1 : effectiveness < 1;
				break;
			}
			default: continue;
			}
			if (matches === negated) return false;
		}
		return true;
	}

	sort(results: SearchRow[], sortCol: string, reverseSort?: boolean) {
		const sortOrder = reverseSort ? -1 : 1;
		if (['hp', 'atk', 'def', 'spa', 'spd', 'spe'].includes(sortCol)) {
			const combined = Dex.getTeambuilderMods(this.formatid).includes('noholdsbarred');
			const bulk = (sortCol === 'def' || sortCol === 'spd') &&
				this.activeFilters?.some(([type, id]) => type === 'pokefilter' && id === 'realbulk');
			if (bulk) {
				const values: { [id: string]: number } = Object.create(null);
				for (const [, id] of results) {
					const stats = this.getBaseStats(this.dex.species.get(id));
					// Level 100, 31 IVs, 252 HP and 252 Def/SpD with a boosting nature.
					const hp = stats.hp === 1 ? 1 : 2 * stats.hp + 204;
					const defense = combined ?
						Math.floor((2 * Math.max(stats.def, stats.spd) + 99) * 11 / 10) +
						2 * Math.min(stats.def, stats.spd) + 36 :
						Math.floor((2 * stats[sortCol] + 99) * 11 / 10);
					values[id] = hp * defense;
				}
				return results.sort((a, b) => (values[b[1]] - values[a[1]]) * sortOrder);
			}
			return results.sort(([rowType1, id1], [rowType2, id2]) => {
				const base1 = this.getBaseStats(this.dex.species.get(id1));
				const base2 = this.getBaseStats(this.dex.species.get(id2));
				const pair = combined ?
					({ atk: 'spa', def: 'spd', spa: 'atk', spd: 'def' } as { [stat: string]: Dex.StatName })[sortCol] : null;
				const stat1 = base1[sortCol as Dex.StatName] + (pair ? base1[pair] : 0);
				const stat2 = base2[sortCol as Dex.StatName] + (pair ? base2[pair] : 0);
				return (stat2 - stat1) * sortOrder;
			});
		} else if (sortCol === 'bst') {
			return results.sort(([rowType1, id1], [rowType2, id2]) => {
				const base1 = this.getBaseStats(this.dex.species.get(id1));
				const base2 = this.getBaseStats(this.dex.species.get(id2));
				let bst1 = base1.hp + base1.atk + base1.def + base1.spa + base1.spd + base1.spe;
				let bst2 = base2.hp + base2.atk + base2.def + base2.spa + base2.spd + base2.spe;
				if (this.dex.gen === 1) {
					bst1 -= base1.spd;
					bst2 -= base2.spd;
				}
				return (bst2 - bst1) * sortOrder;
			});
		} else if (sortCol === 'name') {
			return results.sort(([rowType1, id1], [rowType2, id2]) => {
				const name1 = id1;
				const name2 = id2;
				return (name1 < name2 ? -1 : name1 > name2 ? 1 : 0) * sortOrder;
			});
		}
		throw new Error("invalid sortcol");
	}
}

class BattleAbilitySearch extends BattleTypedSearch<'ability'> {
	getTable() {
		return BattleAbilities;
	}
	getDefaultResults(reverseSort?: boolean): SearchRow[] {
		const results: SearchRow[] = [];
		for (let id in BattleAbilities) {
			results.push(['ability', id as ID]);
		}
		if (reverseSort) results.reverse();
		return results;
	}
	getBaseResults(): SearchRow[] {
		if (!this.species) return this.getDefaultResults();
		const format = this.format;
		const isHackmons = (format.includes('hackmons') || format.endsWith('bh'));
		const isAAA = (format === 'almostanyability' || format.includes('aaa'));
		const dex = this.dex;
		let species = Dex.getTeambuilderSpecies(dex.species.get(this.species), this.formatid, this.set);
		let abilitySet: SearchRow[] = [['header', TL`Abilities`]];

		if (species.isMega) {
			abilitySet.unshift(['html', `Will be <strong>${species.abilities['0']}</strong> after Mega Evolving.`]);
			species = dex.species.get(species.baseSpecies);
		}
		abilitySet.push(['ability', toID(species.abilities['0'])]);
		if (species.abilities['1']) {
			abilitySet.push(['ability', toID(species.abilities['1'])]);
		}
		if (species.abilities['H']) {
			abilitySet.push(['header', TL`Hidden Ability`]);
			abilitySet.push(['ability', toID(species.abilities['H'])]);
		}
		if (species.abilities['S']) {
			abilitySet.push(['header', TL`Special Event Ability`]);
			abilitySet.push(['ability', toID(species.abilities['S'])]);
		}
		if (isAAA || format.includes('metronomebattle') || isHackmons) {
			let abilities: ID[] = [];
			for (let i in this.getTable()) {
				const ability = dex.abilities.get(i);
				if (ability.isNonstandard) {
					if ((isAAA && this.formatType?.includes('champions')) && ability.isNonstandard === 'Unobtainable') {
						// Do nothing
					} else {
						continue;
					}
				}
				if (ability.gen > dex.gen) continue;
				abilities.push(ability.id);
			}

			let goodAbilities: SearchRow[] = [['header', TL`Abilities`]];
			let poorAbilities: SearchRow[] = [['header', TL`Situational Abilities`]];
			let badAbilities: SearchRow[] = [['header', TL`Unviable Abilities`]];
			for (const ability of abilities.sort().map(abil => dex.abilities.get(abil))) {
				let rating = ability.rating;
				if (ability.id === 'normalize') rating = 3;
				if (rating >= 3) {
					goodAbilities.push(['ability', ability.id]);
				} else if (rating >= 2) {
					poorAbilities.push(['ability', ability.id]);
				} else {
					badAbilities.push(['ability', ability.id]);
				}
			}
			abilitySet = [...goodAbilities, ...poorAbilities, ...badAbilities];
			if (species.isMega) {
				if (isAAA) {
					abilitySet.unshift(['html', `Will be <strong>${species.abilities['0']}</strong> after Mega Evolving.`]);
				}
				// species is unused after this, so no need to replace
			}
		}
		this.donors = Object.create(null);
		if (this.omEnabled) {
			const mods = Dex.getTeambuilderMods(this.formatid);
			const original = dex.species.get(this.species);
			const own = Object.values(original.abilities).map(toID);
			const donor = Dex.getTeambuilderDonor(original, this.formatid, this.set?.name);
			if (donor) {
				for (const name of Object.values(donor.abilities)) {
					if (!own.includes(toID(name))) this.donors[toID(name)] = donor.id;
				}
			}
			if (mods.includes('convergence') || (donor && mods.includes('franticfusions'))) {
				const members = mods.includes('convergence') ? Dex.getConvergenceDonors(original, this.formatid) : [donor!];
				const rows = abilitySet.filter(row => row[0] === 'ability');
				const seen = rows.map(row => row[1]);
				for (const member of members) {
					for (const name of Object.values(member.abilities)) {
						const id = toID(name);
						if (seen.includes(id)) continue;
						rows.push(['ability', id]);
						seen.push(id);
						this.donors[id] = member.id;
					}
				}
				abilitySet = [['header', TL`Abilities`], ...rows.sort((a, b) => a[1].localeCompare(b[1]))];
			}
			const banned: string[] = Dex.getTeambuilderFormatData(this.formatid)?.bannedAbilities || [];
			const illegal = abilitySet.filter(row => row[0] === 'ability' && banned.includes(row[1]));
			abilitySet = abilitySet.filter(row => row[0] !== 'ability' || !banned.includes(row[1]));
			if (illegal.length) abilitySet.push(['header', TL`Banned Abilities`], ...illegal);
		}
		if (this.omEnabled && this.isMixAndMega() && this.set?.item) {
			const donor = Dex.getMixAndMegaForme(dex, dex.items.get(this.set.item));
			if (donor) abilitySet.unshift(['html', `Will be <strong>${donor.forme.abilities['0']}</strong> after Mega Evolving.`]);
		}
		return abilitySet;
	}
	filter(row: SearchRow, filters: string[][]) {
		if (!filters) return true;
		if (row[0] !== 'ability') return true;
		const ability = this.dex.abilities.get(row[1]);
		for (const [filterType, value] of filters) {
			switch (filterType) {
			case 'pokemon':
				if (!Dex.hasAbility(this.dex.species.get(value), ability.name)) return false;
				break;
			}
		}
		return true;
	}
	sort(results: SearchRow[], sortCol: string | null, reverseSort?: boolean): SearchRow[] {
		throw new Error("invalid sortcol");
	}
}

class BattleItemSearch extends BattleTypedSearch<'item'> {
	getTable() {
		return BattleItems;
	}
	getDefaultResults(): SearchRow[] {
		let table = BattleTeambuilderTable;
		const formatTable = table[this.getTableKey()];
		if (formatTable?.itemSet || formatTable?.items) {
			table = formatTable;
		} else if (this.dex.gen < 9) {
			table = table[`gen${this.dex.gen}`];
		}
		if (!table.itemSet) {
			table.itemSet = table.items.map((r: any) => {
				if (typeof r === 'string') {
					return ['item', r];
				}
				return [r[0], r[1]];
			});
			table.items = null;
		}
		return table.itemSet;
	}
	getBaseResults(): SearchRow[] {
		if (!this.species) return this.getDefaultResults();
		const speciesName = this.dex.species.get(this.species).name;
		const results = this.getDefaultResults();
		const fortes = this.getForteMoves(true);
		if (fortes.length) return [['header', TL`Fortemons Moves`], ...fortes.map(id => ['move', id] as SearchRow), ...results];
		if (this.isMixAndMega()) {
			const stones = this.getMnmStones();
			const banned = this.getMnmBannedItems();
			const previews = [...stones, ...banned.filter(id => !stones.includes(id))];
			return [...this.groupMnmItems(previews.map(id => ['item', id] as SearchRow)),
				...results.filter(row => row[0] !== 'item' || !previews.includes(row[1]))];
		}
		const speciesSpecific: SearchRow[] = [];
		const abilitySpecific: SearchRow[] = [];
		const abilityItem = {
			protosynthesis: 'boosterenergy',
			quarkdrive: 'boosterenergy',
			// poisonheal: 'toxicorb',
			// toxicboost: 'toxicorb',
			// flareboost: 'flameorb',
		}[toID(this.set?.ability) as string];
		for (const row of results) {
			if (row[0] !== 'item') continue;
			const item = this.dex.items.get(row[1]);
			if (item.itemUser?.includes(speciesName)) speciesSpecific.push(row);
			if (abilityItem === item.id) abilitySpecific.push(row);
		}
		if (speciesSpecific.length) {
			return [
				['header', TL`Specific to ${TL(this.dex.species.get(speciesName))}`],
				...speciesSpecific,
				...results,
			];
		}
		if (abilitySpecific.length) {
			return [
				['header', TL`Specific to ${TL(this.dex.abilities.get(this.set!.ability!))}`],
				...abilitySpecific,
				...results,
			];
		}
		return results;
	}
	override defaultFilter(results: SearchRow[]) {
		if (this.species && !this.dex.species.get(this.species).nfe) {
			results.splice(results.findIndex(row => row[1] === 'eviolite'), 1);
			return results;
		}
		return results;
	}
	filter(row: SearchRow, filters: string[][]) {
		return true;
	}
	sort(results: SearchRow[], sortCol: string | null, reverseSort?: boolean): SearchRow[] {
		throw new Error("invalid sortcol");
	}
}

class BattleMoveSearch extends BattleTypedSearch<'move'> {
	private static nativePoolCache: { [key: string]: ID[] } = Object.create(null);
	private static nativePoolCount = 0;
	static getNativePool(formatid: ID, species: ID, pools: SearchFilter[] = []): ID[] {
		const key = `${formatid}|${species}|${pools.map(row => row.join(':')).join(',')}`;
		const cached = this.nativePoolCache[key];
		if (cached) return cached;
		const search = new BattleMoveSearch('move', formatid, species);
		search.omEnabled = false;
		search.prepareFilters(pools);
		const moves = search.getBaseResults().filter(row => row[0] === 'move').map(row => row[1] as ID);
		if (this.nativePoolCount >= 512) {
			this.nativePoolCache = Object.create(null);
			this.nativePoolCount = 0;
		}
		this.nativePoolCount++;
		this.nativePoolCache[key] = moves;
		return moves;
	}

	private movePool = '';
	private addedMoveIds: string[] = [];
	override prepareFilters(filters: SearchFilter[] | null) {
		const selected = (id: string) => !!filters?.some(([type, value]) => type === 'moveflag' && value === id);
		const pool = selected('customgame') ? 'customgame' : selected('hackmons') ? 'hackmons' :
			selected('natdex') ? 'natdex' : '';
		if (pool === this.movePool) return;
		this.movePool = pool;
		this.baseResults = null;
		this.baseIllegalResults = null;
		this.illegalReasons = null;
		this.results = null;
	}

	getMove(id: string): Dex.Move {
		return Dex.getTeambuilderMove(this.dex.moves.get(id), this.formatid, this.set, this.moveSlot);
	}
	private matchesProperty(id: string, move: Dex.Move): boolean {
		const property = MOVE_PROPERTY_FILTERS[id];
		if (!property) return false;
		if (property.flag) return !!move.flags[property.flag];
		const data = move.filterData;
		const damaging = move.category !== 'Status';
		const listHas = (ids: string) => ids.split(' ').includes(move.id);
		const boostHas = (effects: ({ [stat: string]: number } | undefined)[], sign: number) => effects.some(effect =>
			['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'].some(stat => (effect?.[stat] || 0) * sign > 0));
		switch (id) {
		case 'multihit': return Array.isArray(move.multihit) ? move.multihit[1] > 1 : (move.multihit || 0) > 1;
		case 'technician': return damaging && move.basePower > 0 && move.basePower <= 60 &&
			!move.damage && !data.damageCallback;
		case 'new': return this.addedMoveIds.includes(move.id);
		case 'sf': return damaging && !!move.secondaries?.length;
		case 'recoil': return !!move.recoil || !!data.mindBlownRecoil ||
			listHas('mindblown steelbeam chloroblast highjumpkick supercellslam axekick');
		case 'stab': return damaging &&
			this.getTypes(this.dex.species.get(this.set?.species || this.species)).includes(move.type);
		case 'crit': return !!data.willCrit || move.critRatio > 1 ||
			listHas('frostbreath stormthrow wickedblow surgingstrikes flowertrick');
		case 'priority': return move.priority > 0;
		case 'phaze': return !!data.forceSwitch || listHas('whirlwind roar dragontail circlethrow');
		case 'boostsstats': case 'lowersstats': case 'lowerstargetstats': {
			const selfTarget = ['self', 'allies', 'allySide', 'adjacentAlly', 'adjacentAllyOrSelf'].includes(move.target);
			const self = [selfTarget ? data.boosts : undefined, data.self?.boosts, data.selfBoost?.boosts,
				...(move.secondaries || []).map(effect => effect.self?.boosts), BOOST_OVERRIDES[move.id]];
			const target = [selfTarget ? undefined : data.boosts,
				...(move.secondaries || []).map(effect => effect.boosts), TARGET_BOOST_OVERRIDES[move.id]];
			return id === 'boostsstats' ? boostHas([...self, ...target], 1) :
				boostHas(id === 'lowersstats' ? self : target, -1);
		}
		case 'removal': return listHas('defog rapidspin mortalspin courtchange tidyup');
		case 'hazards': return listHas('spikes toxicspikes stealthrock stickyweb ceaselessedge stoneaxe');
		case 'pivot': return (move.id !== 'revivalblessing' && !!data.selfSwitch) ||
			listHas('uturn voltswitch flipturn partingshot chillyreception teleport shedtail batonpass');
		case 'trapping': return ['partiallytrapped', 'trapped', 'octolock'].includes(data.volatileStatus || '') ||
			listHas('block meanlook spiderweb anchorshot spiritshackle thousandwaves jawlock octolock firespin ' +
				'whirlpool wrap bind clamp infestation magmastorm sandtomb snaptrap thundercage fairylock');
		case 'selfko': return !!data.selfdestruct ||
			listHas('explosion selfdestruct mistyexplosion memento finalgambit healingwish lunardance');
		case 'burn': case 'paralyze': case 'sleep': case 'poison': case 'freeze': {
			const names: { [status: string]: string } = {
				brn: 'burn', par: 'paralyze', slp: 'sleep', psn: 'poison', tox: 'poison', frz: 'freeze',
			};
			const statuses = [move.target !== 'self' ? move.status : '', ...(move.secondaries || []).map(effect => effect.status)];
			const extra: { [move: string]: string[] } = {
				triattack: ['burn', 'paralyze', 'freeze'], direclaw: ['poison', 'paralyze', 'sleep'],
				yawn: ['sleep'], mortalspin: ['poison'],
			};
			return statuses.some(status => names[status] === id) ||
				(move.id !== 'triattack' || this.dex.gen >= 2) && !!extra[move.id]?.includes(id);
		}
		case 'spread': return ['allAdjacentFoes', 'allAdjacent'].includes(move.target);
		case 'natdex': case 'hackmons': case 'customgame': return true;
		}
		return false;
	}

	private moveCovers(move: Dex.Move, types: string[]): boolean {
		if (move.category === 'Status' || !types.length || move.ohko || move.damage || move.filterData.damageCallback ||
			(!move.basePower && !move.basePowerCallback)) return false;
		let effectiveness = 1;
		for (const attack of move.id === 'flyingpress' ? [move.type,
			Dex.getTeambuilderMods(this.formatid).includes('thecardgame') ? 'Normal' : 'Flying'] : [move.type]) {
			for (const defense of types) {
				if (move.id === 'freezedry' && defense === 'Water') {
					effectiveness *= 2;
					continue;
				}
				if (move.id === 'thousandarrows' && (defense === 'Flying' ||
					Dex.getTeambuilderMods(this.formatid).includes('thecardgame') && defense === 'Normal')) continue;
				const code = Dex.getTeambuilderTypeMatchup(attack, defense, this.formatid);
				effectiveness *= code === 1 ? 2 : code === 2 ? 0.5 : code === 3 ? 0 : 1;
			}
		}
		return effectiveness > 1;
	}

	private stabmonsTypesCache: { [key: string]: string[] } = Object.create(null);
	private canGainStabmonsMove(species: Dex.Species, move: Dex.Move): boolean {
		const champions = !!this.formatType?.includes('champions');
		const natdex = !!this.formatType?.includes('natdex');
		const championsOnly = champions && !natdex;
		const minGen = championsOnly || this.formatType?.includes('bdsp') || this.dex.gen === 9 && !natdex ?
			this.dex.gen : species.gen;
		const key = `${species.id}|${move.gen}`;
		let types = this.stabmonsTypesCache[key];
		const dexes: ModdedDex[] = [];
		for (let gen = this.dex.gen; gen >= minGen && gen >= move.gen; gen--) {
			dexes.push(championsOnly ? this.dex : Dex.forGen(gen));
		}
		// NatDex Champions includes both Champions and historical Gen 9 typing.
		if (champions && natdex && dexes.length) dexes.unshift(this.dex);
		if (!types) {
			types = [];
			const data = Dex.getTeambuilderFormatData(this.formatid);
			const allowed = (mon: Dex.Species) => mon.exists && (!championsOnly || !mon.isNonstandard ||
				data?.unbannedSpecies?.includes(mon.id) || data?.unbannedTags?.includes(toID(mon.isNonstandard)));
			for (const dex of dexes) {
				const pokemon = dex.species.get(species.name);
				const originals: Dex.Species[] = [];
				const sourceNames = championsOnly ?
					(Array.isArray(pokemon.battleOnly) ? pokemon.battleOnly : [pokemon.battleOnly || pokemon.name]) :
					Array.isArray(pokemon.changesFrom) ? pokemon.changesFrom : [pokemon.changesFrom || pokemon.name];
				for (const name of sourceNames) {
					originals.push(dex.species.get(name));
				}
				for (const original of originals) if (allowed(original)) types.push(...original.types);
				if (!championsOnly) {
					const base = dex.species.get(pokemon.baseSpecies);
					for (const name of base.otherFormes || []) {
						if (base.prevo && dex.species.get(base.prevo).evos?.includes(name)) continue;
						const forme = dex.species.get(name);
						if (allowed(forme) && !forme.battleOnly && originals.map(original => original.name).includes(forme.changesFrom || '')) {
							types.push(...forme.types);
						}
					}
				}
				let prevo = pokemon.prevo;
				while (prevo) {
					const prior = dex.species.get(prevo);
					if (!prior.exists) break;
					if (allowed(prior)) types.push(...prior.types);
					prevo = prior.prevo;
				}
			}
			this.stabmonsTypesCache[key] = types;
		}
		return dexes.some(dex => types.includes(dex.moves.get(move.id).type));
	}

	private nationalDexMoves(species: Dex.Species): string[] {
		const tables = [BattleTeambuilderTable.learnsets];
		for (let gen = 1; gen <= this.dex.gen; gen++) tables.push(BattleTeambuilderTable[`gen${gen}`]?.learnsets);
		const keys: string[] = [];
		while (species.exists && !keys.includes(species.id)) {
			keys.push(species.id, toID(species.baseSpecies));
			if (species.battleOnly) {
				const sources = Array.isArray(species.battleOnly) ? species.battleOnly : [species.battleOnly];
				keys.push(...sources.map(toID));
			}
			if (!species.prevo) break;
			species = this.dex.species.get(species.prevo);
		}
		const ids: string[] = [];
		for (const key of keys) {
			for (const table of tables) {
				for (const id of Object.keys(table?.[key] || {})) {
					const move = this.dex.moves.get(id);
					if (!ids.includes(id) && move.exists && move.gen <= this.dex.gen && !move.isZ && !move.isMax &&
						!['LGPE', 'Unobtainable', 'CAP', 'Gigantamax'].includes(move.isNonstandard || '')) ids.push(id);
				}
			}
		}
		return ids;
	}

	override sortRow: SearchRow = ['sortmove', ''];
	getTable() {
		return BattleMovedex;
	}
	getDefaultResults(): SearchRow[] {
		let results: SearchRow[] = [];
		results.push(['header', TL`Moves`]);
		for (let id in BattleMovedex) {
			switch (id) {
			case 'paleowave':
				results.push(['header', TL`CAP moves`]);
				break;
			case 'magikarpsrevenge':
				continue;
			}
			results.push(['move', id as ID]);
		}
		return results;
	}
	private moveIsNotUseless(id: ID, species: Dex.Species, moves: string[], set: Dex.PokemonSet | null) {
		// IMPORTANT!
		// Please do not mark moves as useless if there is any doubt whatsoever.
		// I don't care if you think it's clutter or whatever. We are not in the
		// business of taking sides in arguments, or making judgments about
		// specific metagames. If it could potentially be useful in some metagame,
		// it is not useless.
		const dex = this.dex;

		let abilityid: ID = set ? toID(set.ability) : '' as ID;
		const itemid: ID = set ? toID(set.item) : '' as ID;

		if (dex.gen === 1) {
			// Usually not useless for Gen 1
			if ([
				'acidarmor', 'amnesia', 'bind', 'blizzard', 'clamp', 'confuseray', 'counter', 'firespin', 'growth', 'headbutt', 'hyperbeam', 'mirrorcoat', 'mirrormove', 'pinmissile', 'razorleaf', 'sing', 'slash', 'sludge', 'twineedle', 'wrap',
			].includes(id)) {
				return true;
			}

			// Usually useless for Gen 1
			if ([
				'disable', 'haze', 'leechseed', 'roar', 'triattack', 'waterfall', 'whirlwind', 'bonemerang',
			].includes(id)) {
				return false;
			}

			// Not useless only when certain moves aren't present
			switch (id) {
			case 'bubblebeam': return (!moves.includes('surf') && !moves.includes('blizzard'));
			case 'doubleedge': return !moves.includes('bodyslam');
			case 'doublekick': return !moves.includes('submission');
			case 'firepunch': return !moves.includes('fireblast');
			case 'megadrain': return !moves.includes('razorleaf') && !moves.includes('surf');
			case 'megakick': return !moves.includes('hyperbeam');
			case 'reflect': return !moves.includes('barrier') && !moves.includes('acidarmor');
			case 'stomp': return !moves.includes('headbutt');
			case 'submission': return !moves.includes('highjumpkick');
			case 'thunderpunch': return !moves.includes('thunderbolt');
			case 'triattack': return !moves.includes('bodyslam');
			}
			// Useful and Useless moves for Stadium OU, which changes many game mechanics.
			if (this.formatType === 'stadium') {
				if (['doubleedge', 'focusenergy', 'haze'].includes(id)) return true;
				if (['hyperbeam', 'sing', 'hypnosis'].includes(id)) return false;
				switch (id) {
				case 'fly': return !moves.includes('drillpeck');
				case 'dig': return !moves.includes('earthquake');
				}
			}
		}

		if (this.formatType === 'letsgo') {
			if (['megadrain', 'teleport'].includes(id)) return true;
		}

		if (this.formatType === 'metronome') {
			if (id === 'metronome') return true;
		}

		if (itemid === 'pidgeotite') abilityid = 'noguard' as ID;
		if (itemid === 'blastoisinite') abilityid = 'megalauncher' as ID;
		if (itemid === 'aerodactylite') abilityid = 'toughclaws' as ID;
		if (itemid === 'glalitite') abilityid = 'refrigerate' as ID;

		switch (id) {
		case 'fakeout': case 'flamecharge': case 'nuzzle': case 'poweruppunch': case 'trailblaze':
			return abilityid !== 'sheerforce';
		case 'solarbeam': case 'solarblade':
			return ['desolateland', 'drought', 'chlorophyll', 'orichalcumpulse'].includes(abilityid) || itemid === 'powerherb';
		case 'dynamicpunch': case 'grasswhistle': case 'inferno': case 'sing':
			return abilityid === 'noguard';
		case 'heatcrash': case 'heavyslam':
			return species.weightkg >= (species.evos ? 75 : 130);
		case 'aerialace':
			return ['technician', 'toughclaws'].includes(abilityid) && !moves.includes('bravebird');
		case 'ancientpower':
			return ['serenegrace', 'technician'].includes(abilityid) || !moves.includes('powergem');
		case 'aquajet':
			return !moves.includes('jetpunch');
		case 'aurawheel':
			return species.baseSpecies === 'Morpeko';
		case 'axekick':
			return !moves.includes('highjumpkick');
		case 'barrier':
			return !moves.includes('acidarmor');
		case 'bellydrum':
			return moves.includes('aquajet') || moves.includes('jetpunch') || moves.includes('extremespeed') ||
				['iceface', 'unburden'].includes(abilityid);
		case 'bulletseed':
			return ['skilllink', 'technician'].includes(abilityid);
		case 'chillingwater':
			return !moves.includes('scald');
		case 'counter': case 'mirrorcoat':
			return species.baseStats.hp >= 65;
		case 'dazzlinggleam':
			return !moves.includes('alluringvoice') || this.formatType?.includes('doubles');
		case 'darkvoid':
			return dex.gen < 7;
		case 'dualwingbeat':
			return abilityid === 'technician' || !moves.includes('drillpeck');
		case 'electroshot':
			return true;
		case 'feint':
			return abilityid === 'refrigerate';
		case 'futuresight':
			return dex.gen > 5;
		case 'grassyglide':
			return abilityid === 'grassysurge';
		case 'gyroball':
			return species.baseStats.spe <= 60;
		case 'headbutt':
			return abilityid === 'serenegrace';
		case 'hex':
			return !moves.includes('infernalparade');
		case 'hiddenpowerelectric':
			return !(dex.gen < 4 && moves.includes('thunderpunch')) && !moves.includes('thunderbolt');
		case 'hiddenpowerfighting':
			return !(dex.gen < 4 && moves.includes('brickbreak')) && !moves.includes('aurasphere') && !moves.includes('focusblast');
		case 'hiddenpowerfire':
			return !(dex.gen < 4 && moves.includes('firepunch')) && !moves.includes('flamethrower') &&
				!moves.includes('mysticalfire') && !moves.includes('burningjealousy') &&
				!(dex.gen > 5 && moves.includes('incinerate'));
		case 'hiddenpowergrass':
			return !(dex.gen < 4 && moves.includes('leafblade')) ||
				(dex.gen > 3 && !moves.includes('energyball') && !moves.includes('grassknot') && !moves.includes('gigadrain'));
		case 'hiddenpowerice':
			return !moves.includes('icebeam') && (dex.gen < 4 && !moves.includes('icepunch')) ||
				(dex.gen > 5 && !moves.includes('aurorabeam') && !moves.includes('glaciate'));
		case 'hiddenpowerflying':
			return dex.gen < 4 && !moves.includes('drillpeck');
		case 'hiddenpowerbug':
			return dex.gen < 4 && !moves.includes('megahorn');
		case 'hiddenpowerpsychic':
			return species.baseSpecies === 'Unown';
		case 'hyperspacefury':
			return species.id === 'hoopaunbound';
		case 'hypnosis':
			return (dex.gen < 4 && !moves.includes('sleeppowder')) || (dex.gen > 6 && abilityid === 'baddreams');
		case 'icepunch':
			return !moves.includes('icespinner') || ['sheerforce', 'ironfist'].includes(abilityid) || itemid === 'punchingglove';
		case 'iciclecrash':
			return !moves.includes('mountaingale');
		case 'iciclespear':
			return dex.gen > 3;
		case 'icywind':
			// Keldeo needs Hidden Power for Electric/Ghost
			return species.baseSpecies === 'Keldeo' || this.isDoubles;
		case 'incinerate':
			return dex.gen > 5 &&
				!moves.includes('flamethrower') && !moves.includes('mysticalfire') && !moves.includes('burningjealousy');
		case 'infestation':
			return moves.includes('stickyweb');
		case 'irondefense':
			return !moves.includes('acidarmor') && !moves.includes('barrier');
		case 'irontail':
			return dex.gen > 5 && !moves.includes('ironhead') && !moves.includes('gunkshot') && !moves.includes('poisonjab');
		case 'jumpkick':
			return !moves.includes('highjumpkick') && !moves.includes('axekick');
		case 'lastresort':
			return set && set.moves.length < 3;
		case 'leafblade':
			return true;
		case 'leechlife':
			return dex.gen > 6;
		case 'magiccoat':
			return dex.gen > 3;
		case 'meteorbeam':
			return true;
		case 'mysticalfire':
			return dex.gen > 6 && !moves.includes('flamethrower');
		case 'naturepower':
			return dex.gen === 5;
		case 'needlearm':
			return dex.gen < 4;
		case 'nightslash':
			return !moves.includes('crunch') && !(moves.includes('knockoff') && dex.gen >= 6);
		case 'outrage':
			return dex.gen > 3 && !moves.includes('glaiverush');
		case 'petaldance':
			return abilityid === 'owntempo';
		case 'phantomforce':
			return (!moves.includes('poltergeist') && !moves.includes('shadowclaw')) || this.isDoubles;
		case 'poisonfang':
			return species.types.includes('Poison') && !moves.includes('gunkshot') && !moves.includes('poisonjab');
		case 'raindance':
			return dex.gen < 4;
		case 'relicsong':
			return species.id === 'meloetta';
		case 'refresh':
			return !moves.includes('aromatherapy') && !moves.includes('healbell');
		case 'risingvoltage':
			return abilityid === 'electricsurge' || abilityid === 'hadronengine';
		case 'rocktomb':
			return abilityid === 'technician';
		case 'selfdestruct':
			return dex.gen < 5 && !moves.includes('explosion');
		case 'shadowpunch':
			return abilityid === 'ironfist' && !moves.includes('ragefist');
		case 'shelter':
			return !moves.includes('acidarmor') && !moves.includes('irondefense');
		case 'skyuppercut':
			return dex.gen < 4;
		case 'smackdown':
			return species.types.includes('Ground');
		case 'smartstrike':
			return species.types.includes('Steel') && !moves.includes('ironhead');
		case 'soak':
			return abilityid === 'unaware';
		case 'steelwing':
			return !moves.includes('ironhead');
		case 'stompingtantrum':
			return (!moves.includes('earthquake') && !moves.includes('drillrun')) || this.isDoubles;
		case 'stunspore':
			return !moves.includes('thunderwave');
		case 'sunnyday':
			return dex.gen < 4;
		case 'technoblast':
			return dex.gen > 5 && itemid.endsWith('drive') || itemid === 'dousedrive';
		case 'teleport':
			return dex.gen > 7;
		case 'temperflare':
			return (!moves.includes('flareblitz') && !moves.includes('pyroball') && !moves.includes('sacredfire') &&
				!moves.includes('bitterblade') && !moves.includes('firepunch')) || this.isDoubles;
		case 'terrainpulse': case 'waterpulse':
			return ['megalauncher', 'technician'].includes(abilityid) && !moves.includes('originpulse');
		case 'thief':
			return dex.gen === 2;
		case 'toxicspikes':
			return abilityid !== 'toxicdebris';
		case 'triattack':
			return dex.gen > 3;
		case 'trickroom':
			return species.baseStats.spe <= 100;
		case 'wildcharge':
			return !moves.includes('supercellslam');
		case 'zapcannon':
			return abilityid === 'noguard' || (dex.gen < 4 && !moves.includes('thunderwave'));
		}

		if (this.isDoubles && BattleMoveSearch.GOOD_DOUBLES_MOVES.includes(id)) {
			return true;
		}

		const move = dex.moves.get(id);
		if (!move.exists) return true;
		if ((move.status === 'slp' || id === 'yawn') && dex.gen === 9 && !this.formatType) {
			return false;
		}
		if (move.category === 'Status') {
			return BattleMoveSearch.GOOD_STATUS_MOVES.includes(id);
		}
		if (move.basePower < 75) {
			return BattleMoveSearch.GOOD_WEAK_MOVES.includes(id) || (abilityid === 'technician' && move.basePower === 60);
		}
		if (id === 'skydrop') return true;
		// strong moves
		if (move.flags['charge']) {
			return itemid === 'powerherb';
		}
		if (move.flags['recharge']) {
			return false;
		}
		if (move.flags['slicing'] && abilityid === 'sharpness') {
			return true;
		}
		return !BattleMoveSearch.BAD_STRONG_MOVES.includes(id);
	}
	static readonly GOOD_STATUS_MOVES = [
		'acidarmor', 'agility', 'aromatherapy', 'auroraveil', 'autotomize', 'banefulbunker', 'batonpass', 'bellydrum', 'bulkup', 'burningbulwark', 'calmmind', 'chillyreception', 'clangoroussoul', 'coil', 'cottonguard', 'courtchange', 'curse', 'defog', 'destinybond', 'detect', 'disable', 'dragondance', 'encore', 'extremeevoboost', 'filletaway', 'geomancy', 'glare', 'haze', 'healbell', 'healingwish', 'healorder', 'heartswap', 'honeclaws', 'kingsshield', 'leechseed', 'lightscreen', 'lovelykiss', 'lunardance', 'magiccoat', 'maxguard', 'memento', 'milkdrink', 'moonlight', 'morningsun', 'nastyplot', 'naturesmadness', 'noretreat', 'obstruct', 'painsplit', 'partingshot', 'perishsong', 'protect', 'quiverdance', 'recover', 'reflect', 'reflecttype', 'rest', 'revivalblessing', 'roar', 'rockpolish', 'roost', 'shedtail', 'shellsmash', 'shiftgear', 'shoreup', 'silktrap', 'slackoff', 'sleeppowder', 'sleeptalk', 'softboiled', 'spikes', 'spikyshield', 'spore', 'stealthrock', 'stickyweb', 'strengthsap', 'substitute', 'switcheroo', 'swordsdance', 'synthesis', 'tailglow', 'tailwind', 'taunt', 'thunderwave', 'tidyup', 'toxic', 'transform', 'trick', 'victorydance', 'whirlwind', 'willowisp', 'wish', 'yawn',
	] as ID[] as readonly ID[];
	static readonly GOOD_WEAK_MOVES = [
		'accelerock', 'acrobatics', 'aquacutter', 'avalanche', 'barbbarrage', 'bonemerang', 'bouncybubble', 'bulletpunch', 'buzzybuzz', 'ceaselessedge', 'circlethrow', 'clearsmog', 'doubleironbash', 'dragondarts', 'dragontail', 'drainingkiss', 'endeavor', 'facade', 'firefang', 'flipturn', 'flowertrick', 'freezedry', 'frustration', 'geargrind', 'gigadrain', 'grassknot', 'gyroball', 'icefang', 'iceshard', 'iciclespear', 'infernalparade', 'knockoff', 'lastrespects', 'lowkick', 'machpunch', 'mortalspin', 'mysticalpower', 'naturesmadness', 'nightshade', 'nuzzle', 'pikapapow', 'populationbomb', 'psychocut', 'psyshieldbash', 'pursuit', 'quickattack', 'ragefist', 'rapidspin', 'return', 'rockblast', 'ruination', 'saltcure', 'scorchingsands', 'seismictoss', 'shadowclaw', 'shadowsneak', 'sizzlyslide', 'stoneaxe', 'storedpower', 'stormthrow', 'suckerpunch', 'superfang', 'surgingstrikes', 'tachyoncutter', 'tailslap', 'thunderclap', 'tripleaxel', 'tripledive', 'twinbeam', 'uturn', 'vacuumwave', 'veeveevolley', 'voltswitch', 'watershuriken', 'weatherball',
	] as ID[] as readonly ID[];
	static readonly BAD_STRONG_MOVES = [
		'belch', 'burnup', 'crushclaw', 'dragonrush', 'dreameater', 'eggbomb', 'firepledge', 'flyingpress', 'futuresight', 'grasspledge', 'hyperbeam', 'hyperfang', 'hyperspacehole', 'jawlock', 'landswrath', 'megakick', 'megapunch', 'mistyexplosion', 'muddywater', 'nightdaze', 'pollenpuff', 'rockclimb', 'selfdestruct', 'shelltrap', 'skyuppercut', 'slam', 'strength', 'submission', 'synchronoise', 'takedown', 'thrash', 'uproar', 'waterpledge',
	] as ID[] as readonly ID[];
	static readonly GOOD_DOUBLES_MOVES = [
		'allyswitch', 'bulldoze', 'coaching', 'electroweb', 'faketears', 'fling', 'followme', 'healpulse', 'helpinghand', 'junglehealing', 'lifedew', 'lunarblessing', 'muddywater', 'pollenpuff', 'psychup', 'ragepowder', 'safeguard', 'skillswap', 'snipeshot', 'wideguard', 'decorate', 'snarl',
	] as ID[] as readonly ID[];
	getBaseResults() {
		if (!this.species) return this.getDefaultResults();
		const dex = this.dex;
		let species = dex.species.get(this.species);
		const format = this.format;
		const isHackmons = (format.includes('hackmons') || format.endsWith('bh'));
		const isSTABmons = (format.includes('stabmons') || format === 'staaabmons');
		const isTradebacks = format.includes('tradebacks');
		const regionBornLegality = dex.gen >= 6 &&
			(/^battle(spot|stadium|festival)/.test(format) || format.startsWith('bss') ||
				format.startsWith('vgc') || (dex.gen === 9 && !this.formatType?.includes('natdex')));

		let learnsetid = this.firstLearnsetid(species.id);
		let moves: string[] = [];
		let sketchMoves: string[] = [];
		let sketch = false;
		let gen = `${dex.gen}`;
		const lsetTable = this.getLearnsetTable();
		while (learnsetid) {
			let learnset = lsetTable.learnsets[learnsetid];
			if (learnset) {
				for (let moveid in learnset) {
					let learnsetEntry = learnset[moveid];
					const move = dex.moves.get(moveid);
					const minGenCode: { [gen: number]: string } = { 6: 'p', 7: 'q', 8: 'g', 9: 'a' };
					if (regionBornLegality && !learnsetEntry.includes(minGenCode[dex.gen])) {
						continue;
					}
					if (
						this.eggMovesOnly(learnsetid, species.id) &&
						(!learnsetEntry.includes('e') || dex.gen !== 9)
					) {
						continue;
					}
					if (
						!learnsetEntry.includes(gen) &&
						(!isTradebacks ? true : !(move.gen <= dex.gen && learnsetEntry.includes(`${dex.gen + 1}`)))
					) {
						continue;
					}
					if (!this.formatType?.includes('natdex') && move.isNonstandard === "Past") {
						continue;
					}
					if (
						this.formatType?.startsWith('dlc1') &&
						BattleTeambuilderTable['gen8dlc1']?.nonstandardMoves.includes(moveid)
					) {
						continue;
					}
					if (
						this.formatType?.includes('predlc') &&
						BattleTeambuilderTable['gen9predlc']?.nonstandardMoves.includes(moveid)
					) {
						continue;
					}
					if (
						this.formatType?.includes('svdlc1') &&
						BattleTeambuilderTable['gen9dlc1']?.nonstandardMoves.includes(moveid)
					) {
						continue;
					}
					if (moves.includes(moveid)) continue;
					moves.push(moveid);
					if (moveid === 'sketch') sketch = true;
					if (moveid === 'hiddenpower') {
						moves.push(
							'hiddenpowerbug', 'hiddenpowerdark', 'hiddenpowerdragon', 'hiddenpowerelectric', 'hiddenpowerfighting', 'hiddenpowerfire', 'hiddenpowerflying', 'hiddenpowerghost', 'hiddenpowergrass', 'hiddenpowerground', 'hiddenpowerice', 'hiddenpowerpoison', 'hiddenpowerpsychic', 'hiddenpowerrock', 'hiddenpowersteel', 'hiddenpowerwater'
						);
					}
				}
			}
			learnsetid = this.nextLearnsetid(learnsetid, species.id, true);
		}
		const nativeMoves = moves.slice();
		if (sketch || isHackmons) {
			if (isHackmons) moves = [];
			for (let id in BattleMovedex) {
				if (!format.startsWith('cap') && (id === 'paleowave' || id === 'shadowstrike')) continue;
				const move = dex.moves.get(id);
				if (move.gen > dex.gen || !move.exists) continue;
				if (sketch) {
					if (move.flags['nosketch'] || move.isMax || move.isZ) continue;
					if (move.isNonstandard && move.isNonstandard !== 'Past') continue;
					if (move.isNonstandard === 'Past' && this.formatType !== 'natdex') continue;
					sketchMoves.push(move.id);
				} else {
					if (!(dex.gen < 8 || this.formatType === 'natdex') && move.isZ) continue;
					if (typeof move.isMax === 'string') continue;
					if (move.isMax && dex.gen > 8) continue;
					if (move.isNonstandard === 'Past' && this.formatType !== 'natdex') continue;
					if (move.isNonstandard === 'LGPE' && this.formatType !== 'letsgo') continue;
					moves.push(move.id);
				}
			}
		}
		if (this.formatType === 'metronome') moves = ['metronome'];
		if (isSTABmons && this.omEnabled) {
			const restricted: string[] = Dex.getTeambuilderFormatData(this.formatid)?.restrictedMoves || [];
			for (const id in this.getTable()) {
				const move = dex.moves.get(id);
				if (moves.includes(id) || restricted.includes(id) || !Dex.isTeambuilderMoveAvailable(move, this.formatid)) continue;
				if (this.canGainStabmonsMove(species, move)) moves.push(id);
			}
		}

		this.donors = Object.create(null);
		const mods = this.omEnabled ? Dex.getTeambuilderMods(this.formatid) : [];
		const data = Dex.getTeambuilderFormatData(this.formatid);
		const restricted: string[] = data?.restrictedMoves || [];
		const donor = this.omEnabled ? Dex.getTeambuilderDonor(species, this.formatid, this.set?.name) : null;
		const fromDonor = (member: Dex.Species) => {
			return BattleMoveSearch.getNativePool(this.formatid, member.id, this.activeFilters?.filter(([type, value]) =>
				type === 'moveflag' && ['natdex', 'hackmons', 'customgame'].includes(value)));
		};
		if (donor && mods.includes('inheritance')) moves = [];
		const members = mods.includes('convergence') ? Dex.getConvergenceDonors(species, this.formatid) :
			donor && (mods.includes('crossevolution') || mods.includes('inheritance')) ? [donor] : [];
		for (const member of members) {
			for (const id of fromDonor(member)) {
				if (moves.includes(id)) continue;
				moves.push(id);
				if (!nativeMoves.includes(id)) this.donors[id] = member.id;
			}
		}
		const letters = [species.id[0]];
		let ancestor = species;
		while (ancestor.prevo || ancestor.changesFrom === 'Silvally') {
			ancestor = dex.species.get(ancestor.changesFrom === 'Silvally' ? 'Type: Null' : ancestor.prevo);
			if (!ancestor.exists || letters.length > 5) break;
			letters.push(ancestor.id[0]);
		}
		let sharedType: string | undefined;
		if (mods.includes('typemons')) {
			for (const set of this.team || []) {
				const native = fromDonor(dex.species.get(set.species));
				let extra: string | undefined;
				for (const name of set.moves) {
					if (toID(name) && !native.includes(toID(name)) && !restricted.includes(toID(name)) &&
						!Dex.getTeambuilderBannedMoves(this.formatid).includes(toID(name)) &&
						Dex.isTeambuilderMoveAvailable(dex.moves.get(name), this.formatid)) { extra = name; break; }
				}
				if (extra) { sharedType = dex.moves.get(extra).type; break; }
			}
		}
		if (mods.some(mod => ['alphabetcup', 'camove', 'typemons'].includes(mod))) {
			for (const id in BattleMovedex) {
				const move = dex.moves.get(id);
				if (restricted.includes(id) || !Dex.isTeambuilderMoveAvailable(move, this.formatid)) continue;
				if (mods.includes('camove') || (mods.includes('alphabetcup') && letters.includes(id[0])) ||
					(mods.includes('typemons') && move.type === sharedType)) {
					if (!moves.includes(id)) moves.push(id);
				}
			}
		}
		if (sketch) nativeMoves.push(...sketchMoves.filter(id => !nativeMoves.includes(id)));
		if (this.movePool === 'natdex') {
			const historical = this.nationalDexMoves(species);
			moves.push(...historical.filter(id => !moves.includes(id)));
			nativeMoves.push(...historical.filter(id => !nativeMoves.includes(id)));
		} else if (this.movePool === 'hackmons' || this.movePool === 'customgame') {
			moves = Object.keys(BattleMovedex).filter(id => {
				const move = dex.moves.get(id);
				if (!move.exists || move.gen > dex.gen) return false;
				if (this.movePool === 'customgame') return true;
				return !move.isZ && !move.isMax && (!move.isNonstandard ||
					(move.isNonstandard === 'Past' && !!this.formatType?.includes('natdex')) ||
					(move.isNonstandard === 'LGPE' && this.formatType === 'letsgo'));
			});
			sketchMoves = [];
		}
		this.addedMoveIds = moves.filter(id => !nativeMoves.includes(id));

		moves.sort();
		sketchMoves.sort();

		let usableMoves: SearchRow[] = [];
		let uselessMoves: SearchRow[] = [];
		const fortemons = Dex.getTeambuilderMods(this.formatid).includes('fortemons');
		for (const id of moves) {
			const isUsable = fortemons || this.moveIsNotUseless(id as ID, species, moves, this.set);
			if (isUsable) {
				if (!usableMoves.length) usableMoves.push(['header', TL`Moves`]);
				usableMoves.push(['move', id as ID]);
			} else {
				if (!uselessMoves.length) uselessMoves.push(['header', TL`Usually useless moves`]);
				uselessMoves.push(['move', id as ID]);
			}
		}
		if (sketchMoves.length) {
			usableMoves.push(['header', TL`Sketched moves`]);
			uselessMoves.push(['header', TL`Useless sketched moves`]);
		}
		for (const id of sketchMoves) {
			const isUsable = this.moveIsNotUseless(id as ID, species, sketchMoves, this.set);
			if (isUsable) {
				usableMoves.push(['move', id as ID]);
			} else {
				uselessMoves.push(['move', id as ID]);
			}
		}
		return [...usableMoves, ...uselessMoves];
	}
	filter(row: SearchRow, filters: string[][]) {
		if (!filters || row[0] !== 'move') return true;
		const move = this.getMove(row[1]);
		for (const [rawType, value] of filters) {
			const negated = rawType.startsWith('!');
			const type = negated ? rawType.slice(1) : rawType;
			let matches: boolean;
			switch (type) {
			case 'or': matches = readSearchOr(value).some(branch => this.filter(row, [branch])); break;
			case 'type': matches = move.type === value; break;
			case 'category': matches = move.category === value; break;
			case 'movecoverage': matches = this.moveCovers(move, value.split('/')); break;
			case 'moveflag': {
				matches = this.matchesProperty(value, move);
				break;
			}
			case 'pokemon': matches = this.canLearn(value as ID, move.id); break;
			default: continue;
			}
			if (matches === negated) return false;
		}
		return true;
	}

	sort(results: SearchRow[], sortCol: string, reverseSort?: boolean): SearchRow[] {
		const sortOrder = reverseSort ? -1 : 1;
		switch (sortCol) {
		case 'power':
			let powerTable: { [id: string]: number | undefined } = {
				return: 102, frustration: 102, spitup: 300, trumpcard: 200, naturalgift: 80, grassknot: 120,
				lowkick: 120, gyroball: 150, electroball: 150, flail: 200, reversal: 200, present: 120,
				wringout: 120, crushgrip: 120, heatcrash: 120, heavyslam: 120, fling: 130, magnitude: 150,
				beatup: 24, punishment: 1020, psywave: 1250, nightshade: 1200, seismictoss: 1200,
				dragonrage: 1140, sonicboom: 1120, superfang: 1350, endeavor: 1399, sheercold: 1501,
				fissure: 1500, horndrill: 1500, guillotine: 1500,
			};
			return results.sort(([rowType1, id1], [rowType2, id2]) => {
				let move1 = this.getMove(id1);
				let move2 = this.getMove(id2);
				let pow1 = move1.basePower || powerTable[id1] || (move1.category === 'Status' ? -1 : 1400);
				let pow2 = move2.basePower || powerTable[id2] || (move2.category === 'Status' ? -1 : 1400);
				return (pow2 - pow1) * sortOrder;
			});
		case 'accuracy':
			return results.sort(([rowType1, id1], [rowType2, id2]) => {
				let accuracy1 = this.getMove(id1).accuracy || 0;
				let accuracy2 = this.getMove(id2).accuracy || 0;
				if (accuracy1 === true) accuracy1 = 101;
				if (accuracy2 === true) accuracy2 = 101;
				return (accuracy2 - accuracy1) * sortOrder;
			});
		case 'priority':
			return results.sort((a, b) =>
				(this.getMove(b[1]).priority - this.getMove(a[1]).priority) * sortOrder ||
				a[1].localeCompare(b[1]));
		case 'pp':
			return results.sort(([rowType1, id1], [rowType2, id2]) => {
				let pp1 = this.getMove(id1).pp || 0;
				let pp2 = this.getMove(id2).pp || 0;
				return (pp2 - pp1) * sortOrder;
			});
		case 'name':
			return results.sort(([rowType1, id1], [rowType2, id2]) => {
				const name1 = id1;
				const name2 = id2;
				return (name1 < name2 ? -1 : name1 > name2 ? 1 : 0) * sortOrder;
			});
		}
		throw new Error("invalid sortcol");
	}
}

class BattleCategorySearch extends BattleTypedSearch<'category'> {
	getTable() {
		return { physical: 1, special: 1, status: 1 };
	}
	getDefaultResults(reverseSort?: boolean): SearchRow[] {
		const results: SearchRow[] = [
			['category', 'physical' as ID],
			['category', 'special' as ID],
			['category', 'status' as ID],
		];
		if (reverseSort) results.reverse();
		return results;
	}
	getBaseResults() {
		return this.getDefaultResults();
	}
	filter(row: SearchRow, filters: string[][]): boolean {
		throw new Error("invalid filter");
	}
	sort(results: SearchRow[], sortCol: string | null, reverseSort?: boolean): SearchRow[] {
		throw new Error("invalid sortcol");
	}
}

class BattleTypeSearch extends BattleTypedSearch<'type'> {
	getTable() {
		return window.BattleTypeChart;
	}
	getDefaultResults(reverseSort?: boolean): SearchRow[] {
		const results: SearchRow[] = [];
		for (let id in window.BattleTypeChart) {
			results.push(['type', id as ID]);
		}
		if (reverseSort) results.reverse();
		return results;
	}
	getBaseResults() {
		return this.getDefaultResults();
	}
	filter(row: SearchRow, filters: string[][]): boolean {
		throw new Error("invalid filter");
	}
	sort(results: SearchRow[], sortCol: string | null, reverseSort?: boolean): SearchRow[] {
		throw new Error("invalid sortcol");
	}
}
