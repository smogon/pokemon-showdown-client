/**
 * Rock-Paper-Scissors and Chess battles against Fake Zarel.
 *
 * @license AGPLv3
 */

import { PS, type RoomOptions } from "./client-main.ts";
import { BattlePanel, BattleRoom } from "./panel-battle.tsx";
import type { BattleScene } from "./battle-animations.ts";
import { toID } from "./battle-dex.ts";
import type { Args } from "./battle-text-parser.ts";

const zarelBattleMoves = {
	Rock: {
		beats: 'Scissors', verb: 'crushes', type: 'Silicate', color: 'Rock',
		handColor: '#8c7968', animation: 'Rock Throw',
	},
	Paper: {
		beats: 'Rock', verb: 'covers', type: 'Organic', color: 'Grass',
		handColor: '#788665', animation: 'Razor Leaf',
	},
	Scissors: {
		beats: 'Paper', verb: 'cuts', type: 'Metallic', color: 'Steel',
		handColor: '#858b98', animation: 'X-Scissor',
	},
} as const;
type ZarelBattleMove = keyof typeof zarelBattleMoves;
const chessMoves = ["Queen's Gambit", "Sicilian Defense", "En Passant", "Bongcloud Attack"] as const;
type ChessMove = typeof chessMoves[number];
const chessBlackoutMessage = 'You blacked out...';

type BattleReply<ID extends string = string> = { message: string, next: ID };
type BattleDialogue<ID extends string = string> = Record<ID, { message: string[], replies: BattleReply<ID>[] }>;

const rpsDialogue: BattleDialogue<'hello' | 'chance' | 'randomly'> = {
	hello: {
		message: [
			"Pokémon Showdown's mascot is Meloetta!",
			"The Aria forme is about using its voice, and represents our chatrooms.",
			"The Pirouette forme is Fighting-type, and represents KICKING YOUR ASS!",
		],
		replies: [
			{ message: "This is a game of chance.", next: 'chance' },
		],
	},
	chance: {
		message: [
			"Funny story, actually.",
			"Rock Paper Scissors is actually a real game with strategic depth. They have tournaments!",
			"Sure, if you play randomly, you'll have average results.",
			"But average results won't win a tournament. So tournament players don't play randomly.",
			"And tournament winners tend to be people who are actually really good at taking advantage of that.",
			"Isn't that cool?",
		],
		replies: [
			{ message: "...You're playing randomly, though.", next: 'randomly' },
		],
	},
	randomly: {
		message: [
			"Oh, yeah. You're right. THIS is a game of chance.",
			"And I'm using the same RNG that makes your Stone Edges miss!",
		],
		replies: [],
	},
};

const chessDialogue: BattleDialogue<
	'hello' | 'how' | 'queensgambit' | 'siciliandefense' | 'blunder' | 'enpassant' | 'holyhell' |
	'bongcloudattack' | 'magnus' | 'what'
> = {
	hello: {
		message: [
			"Ah, yes, the game of kings.",
		],
		replies: [
			{ message: "I'm pretty sure this isn't how you play chess.", next: 'how' },
		],
	},
	how: {
		message: [
			"Feeling scared? You should be, I just rolled a natural 20.",
			"Go fish.",
		],
		replies: [],
	},
	queensgambit: {
		message: [
			"You know, meta is to decline the Queen's Gambit.",
			"But where's the fun in playing meta?",
		],
		replies: [],
	},
	siciliandefense: {
		message: [
			"You fell victim to one of the classic blunders...",
		],
		replies: [
			{ message: "Inconceivable!", next: 'blunder' },
		],
	},
	blunder: {
		message: [],
		replies: [],
	},
	enpassant: {
		message: [
			"???",
		],
		replies: [
			{ message: "Google En Passant.", next: 'holyhell' },
		],
	},
	holyhell: {
		message: [
			"Holy hell.",
		],
		replies: [],
	},
	bongcloudattack: {
		message: [
			"Oh hey, I know someone who's an expert in Bongcloud play.",
		],
		replies: [],
	},
	magnus: {
		message: [
			"Hold on, a friend just stopped by.",
			"Magnus! Nice to see you! Yeah, we're just playing a friendly chess game.",
			"You know, it'd be funny if you suggested a follow-up move here...",
		],
		replies: [
			{ message: "?!?!?!! What just happened here?", next: 'what' },
		],
	},
	what: {
		message: [
			"Honestly, I don't know either.",
		],
		replies: [],
	},
};

class ZarelBattleRoom extends BattleRoom {
	readonly moves = Object.keys(zarelBattleMoves) as ZarelBattleMove[];
	readonly isChess = this.id === 'battle-zarel-chess';
	readonly dialogueTree: BattleDialogue = this.isChess ? chessDialogue : rpsDialogue;
	dialogue = this.dialogueTree.hello;
	result = '';
	hands: { p1: ZarelBattleMove, p2: ZarelBattleMove } | null = null;
	chessMovesPlayed: ChessMove[] = [];

	constructor(options: RoomOptions) {
		super({ ...options, connectMode: null });
		if (this.isChess) this.title = '[Chess] Battle with Zarel';
	}
	startMatch() {
		let switches: string[];
		if (this.isChess) {
			switches = [
				'|switch|p1a: Pawn|Pawniard|100/100', '|switch|p1b: Pawn|Pawniard|100/100',
				'|switch|p2a: Pawn|Pawniard, shiny|100/100', '|switch|p2b: Pawn|Pawniard, shiny|100/100',
			];
		} else {
			const playerHasAria = Math.random() < 0.5;
			switches = [
				`|switch|p1a: Meloetta|${playerHasAria ? 'Meloetta' : 'Meloetta-Pirouette'}|100/100`,
				`|switch|p2a: Meloetta|${playerHasAria ? 'Meloetta-Pirouette' : 'Meloetta'}|100/100`,
			];
		}
		this.result = '';
		this.hands = null;
		this.chessMovesPlayed = [];
		this.dialogue = this.dialogueTree.hello;
		this.battle.isReplay = false;
		this.battle.setQueue([
			'|gen|9', this.isChess ? '|gametype|doubles' : '|gametype|singles',
			this.isChess ? '|tier|Chess' : '|tier|Rock Paper Scissors',
			`|player|p1|${PS.user.name || 'You'}|${PS.user.avatar}`, '|player|p2|Zarel|scientist-gen4dp',
			`|teamsize|p1|${this.isChess ? 2 : 1}`, `|teamsize|p2|${this.isChess ? 2 : 1}`, '|start', ...switches,
			'|turn|1',
			...this.dialogue.message.map(message => `|c|~Zarel|${message}`),
		]);
		this.battle.seekTurn(Infinity);
		this.update(null);
	}
	chooseReply(reply: BattleReply) {
		if (!this.dialogue.replies.includes(reply)) return;
		this.dialogue = this.dialogueTree[reply.next];
		this.receiveBatch([
			['c', PS.user.named ? PS.user.name : ' You', reply.message],
			...this.dialogue.message.map((message): Args => ['c', '~Zarel', message]),
		]);
	}
	queueDialogue(id: string) {
		this.dialogue = this.dialogueTree[id];
		// Use battle.add to keep chat in turn order. receiveBatch shows chat immediately.
		for (const message of this.dialogue.message) this.battle.add(`|c|~Zarel|${message}`);
	}
	isZarelTurn() {
		return this.chessMovesPlayed.length === this.battle.turn || this.chessMovesPlayed.length === 2;
	}
	canChooseChessMove(move: ChessMove) {
		const battle = this.battle;
		if (!battle.atQueueEnd || battle.ended || this.isZarelTurn()) return false;
		if (move === 'En Passant' && battle.turn === 1) return false;
		return !this.chessMovesPlayed.includes(move);
	}
	gambitCapture(pawn: string): Args[] {
		return [
			['-anim', 'p2b: Pawn', 'Tackle', pawn],
			['-damage', pawn, '0 fnt'], ['faint', pawn],
		];
	}
	chooseChessMove(move: ChessMove) {
		if (!this.canChooseChessMove(move)) return;
		const { p1, p2, turn } = this.battle;
		const pawn = p1.active.find(piece => piece?.name === 'Pawn')!.getIdent();
		this.chessMovesPlayed.push(move);
		const round: Args[] = [['message', `You used **${move}**.`]];
		if (move === "Queen's Gambit") {
			round.push(['-anim', pawn, 'Attract', 'p2b: Pawn']);
			if (turn === 2) round.push(...this.gambitCapture(pawn));
		} else if (move === 'En Passant') {
			round.push(
				['-anim', pawn, 'Tackle', p2.active[0]!.getIdent()],
				['-damage', 'p2b: Pawn', '0 fnt'], ['faint', 'p2b: Pawn']
			);
		} else {
			const king = move === 'Bongcloud Attack';
			const species = king ? 'Kingambit' : 'Pawniard';
			const replacement = king ? pawn.replace('Pawn', 'King') : pawn;
			if (!p1.pokemon.some(p => !p.fainted && !p.isActive() && p.speciesForme === species)) {
				round.push(['teamsize', 'p1', String(p1.totalPokemon + 1)]);
			}
			round.push(['switch', replacement, species, '100/100']);
		}
		this.receiveBatch(round);
		this.queueDialogue(toID(move));
	}
	openingResponse(): Args[] {
		switch (this.chessMovesPlayed[0]) {
		case "Queen's Gambit":
			return [
				['message', "Zarel used **Queen's Gambit Accepted**."],
				...this.gambitCapture('p1a: Pawn'),
			];
		case 'Sicilian Defense':
			return [
				['message', 'Zarel used **Sicilian Defense: Dragon Variation**.'],
				['teamsize', 'p2', '3'], ['switch', 'p2a: Bishop', 'Rayquaza, shiny', '100/100'],
			];
		case 'Bongcloud Attack':
			return [
				['message', 'Zarel used **Double Bongcloud**.'],
				['teamsize', 'p2', '3'], ['switch', 'p2a: King', 'Kingambit, shiny', '100/100'],
			];
		}
		return [];
	}
	startZarelTurn() {
		const battle = this.battle;
		if (!battle.atQueueEnd || battle.ended || !this.isZarelTurn()) return;
		if (battle.turn === 1) {
			this.receiveBatch([...this.openingResponse(), ['turn', '2']]);
			return;
		}
		this.queueDialogue('magnus');
		this.receiveBatch([
			['message', 'Zarel asked Magnus Carlsen for help!', '[major]'],
			['message', chessBlackoutMessage],
			['callback', 'blackout'],
			...battle.p1.pokemon.filter(p => p.isActive()).map((p): Args => ['faint', p.getIdent(), '[silent]']),
			['turn', '42'],
			['message', 'You regained consciousness!'],
			['win', 'Zarel'],
		]);
	}
	setFinalBoard() {
		const { p1, p2 } = this.battle;
		let king = p1.pokemon.find(pokemon => pokemon.speciesForme === 'Kingambit');
		if (!king) {
			p1.totalPokemon++;
			king = p1.addPokemon('King', 'p1: King', 'Kingambit');
		}
		for (const piece of p1.pokemon) {
			if (piece.fainted) continue;
			piece.healthParse('0/100 fnt');
			p1.faintCounter++;
		}
		p1.replace(king, 0);
		this.battle.scene.updateSidebar(p1);

		for (const piece of p2.pokemon) {
			if (piece.fainted) continue;
			const bishop = p2.addPokemon('Bishop', 'p2: Bishop', 'Bisharp, shiny', p2.pokemon.indexOf(piece));
			if (piece.isActive()) p2.replace(bishop, piece.slot);
		}
	}
	chooseMove(hand: ZarelBattleMove) {
		const battle = this.battle;
		if (!battle.atQueueEnd || battle.ended) return;
		// Perfectly random. What's a few feldspars between friends?
		const roll = Math.random();
		const other = roll < 0.34 ? 'Rock' : roll < 0.67 ? 'Paper' : 'Scissors';
		this.hands = { p1: hand, p2: other };
		const round: Args[] = [
			['callback', 'rps'],
			['message', `You used **${hand}**!\nZarel used **${other}**!`],
		];
		let next: Args = ['turn', String(battle.turn + 1)];
		if (hand === other) {
			this.result = `It's a tie!`;
			round.push(['-message', this.result]);
		} else {
			const wins = zarelBattleMoves[hand].beats === other;
			const winHand = wins ? hand : other;
			const loseHand = wins ? other : hand;
			const attacker = (wins ? battle.p1 : battle.p2).active[0]!;
			const target = (wins ? battle.p2 : battle.p1).active[0]!;
			const hp = target.hp - target.maxhp / 2;
			this.result = `${winHand} ${zarelBattleMoves[winHand].verb} ${loseHand.toLowerCase()}. ` +
				`${wins ? 'You win' : 'Zarel wins'}!`;
			round.push(['-message', this.result]);
			round.push(['-anim', attacker.getIdent(), zarelBattleMoves[winHand].animation, target.getIdent()]);
			round.push(['-damage', target.getIdent(), hp ? `${hp}/${target.maxhp}` : '0 fnt', '[silent]']);
			if (!hp) {
				round.push(['faint', target.getIdent()]);
				next = ['win', (wins ? battle.p1 : battle.p2).name];
			}
		}
		round.push(next);
		this.receiveBatch(round);
	}
	override sendDirect(message: string) {
		if (message.startsWith('/') && !message.startsWith('//')) {
			this.receiveBatch([['error', 'This command is unavailable in a local battle.']]);
		} else {
			this.receiveBatch([['c', PS.user.name || 'You', message]]);
		}
	}
}

class ZarelBattlePanel extends BattlePanel<ZarelBattleRoom> {
	static override readonly id = 'battle-zarel';
	static override readonly routes = ['battle-zarel', 'battle-zarel-chess'];
	static override readonly Model = ZarelBattleRoom;
	static readonly title = '[RPS] Battle with Zarel';

	$cover: JQuery | null = null;
	$hands: JQuery | null = null;

	override componentDidMount() {
		super.componentDidMount();
		const room = this.props.room;
		if (room.isChess) {
			room.battle.subscribe(state => {
				if (state === 'callback') this.blackout();
				if (state === 'ended') room.setFinalBoard();
				if (room.battle.ended && (state === 'ended' || state === 'atqueueend')) {
					const king = room.battle.p1.active[0];
					king?.sprite?.$el.css('transform', 'rotate(90deg)');
				}
				if (state === 'ended' && this.$cover && room.battle.scene.animating) {
					(room.battle.scene as BattleScene).waitFor(this.$cover.fadeOut(500));
				}
				if (state === 'atqueueend' || state === 'paused' || state === 'error') this.clearBlackout();
				this.forceUpdate();
			});
		} else {
			room.battle.subscribe(state => {
				if (state === 'callback') this.revealHands();
				if (state === 'turn' || state === 'ended') this.clearHands(true);
				if (state === 'atqueueend' || state === 'paused' || state === 'error') this.clearHands();
				this.forceUpdate();
			});
		}
		if (!room.battle.stepQueue.length) room.startMatch();
	}
	override componentWillUnmount() {
		this.clearBlackout();
		this.clearHands();
		super.componentWillUnmount();
	}
	revealHands() {
		const { battle, hands } = this.props.room;
		const scene = battle.scene as BattleScene;
		battle.resetTurnsSinceMoved();
		if (!hands || !scene.animating || PS.prefs.getBattleSpeed() === 'off') return;
		battle.waitForAnimations = false;
		scene.wait(650 / scene.acceleration);
		this.$hands = $('<div></div>').insertBefore(scene.$fx);
		const position = (z: number, scale: number) => {
			const pos = scene.pos({ z, y: 10, scale }, { w: 60, h: 60 });
			return { ...pos, fontSize: pos.width * 0.58 };
		};
		for (const id of ['p1', 'p2'] as const) {
			const side = battle[id];
			const hand = hands[id];
			const $hand = $(`<i class="fa fa-hand-${toID(hand)}-o" aria-hidden="true"></i>`).css({
				position: 'absolute', display: 'flex', alignItems: 'center', justifyContent: 'center',
				background: zarelBattleMoves[hand].handColor, color: 'white', borderRadius: '50%',
				boxSizing: 'border-box', border: '2px solid white', boxShadow: '0 2px 5px #0005',
				...position(side.behind(-20), 0.4), opacity: 0,
			});
			if (!side.isFar) $hand.addClass('fa-flip-horizontal');
			this.$hands.append($hand);
			$hand.animate(position(side.behind(-56), 1), 180 / scene.acceleration);
		}
	}
	clearHands(fade = false) {
		const $hands = this.$hands;
		if (!$hands) return;
		this.$hands = null;
		if (fade) {
			$hands.fadeOut(150 / this.props.room.battle.scene.acceleration, () => $hands.remove());
		} else {
			$hands.remove();
		}
	}
	blackout() {
		const scene = this.props.room.battle.scene as BattleScene;
		if (!scene.animating || PS.prefs.getBattleSpeed() === 'off') return;
		this.$cover = $('<div class="chess-blackout" aria-hidden="true"></div>').css({
			position: 'fixed', inset: 0, zIndex: 10000, background: 'black', color: 'white',
			display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '16pt',
		}).text(chessBlackoutMessage).appendTo(document.body).hide();
		scene.waitFor(this.$cover.delay(1400).fadeIn(500));
	}
	clearBlackout() {
		this.$cover?.stop(true).remove();
		this.$cover = null;
	}
	override renderChatEntry(left: number) {
		const room = this.props.room;
		const replies = room.dialogue.replies;
		if (!replies.length || (room.isChess && !room.battle?.atQueueEnd)) return <></>;
		return <div class="chat-log-add" style={{ left }} role="group" aria-label="Reply to Zarel">
			{replies.map(reply => <button key={reply.message} class="button" onClick={() => room.chooseReply(reply)}>
				{reply.message}
			</button>)}
		</div>;
	}
	override renderControls() {
		const room = this.props.room;
		if (!room.battle) return null;
		return room.isChess ? this.renderChessControls() : this.renderRPSControls();
	}
	renderChessControls() {
		const room = this.props.room;
		const battle = room.battle;
		const ready = battle.atQueueEnd;
		return <div class="inline-controls">
			{battle.ended ? (
				<div class="whatdo">Zarel wins!</div>
			) : room.isZarelTurn() ? <>
				<div class="whatdo">Zarel's turn.</div>
				<p>
					<button class="button" disabled={!ready} onClick={() => room.startZarelTurn()}>Zarel's turn</button>
				</p>
			</> : <>
				<div class="whatdo">Your turn.</div>
				<div class="movecontrols">
					<div class="movemenu">
						{chessMoves.map(move => <button
							key={move} class="movebutton" disabled={!room.canChooseChessMove(move)}
							onClick={() => room.chooseChessMove(move)}
						>{move}</button>)}
					</div>
				</div>
			</>}
		</div>;
	}
	renderRPSControls() {
		const room = this.props.room;
		const battle = room.battle;
		const ready = battle.atQueueEnd;
		return <div class="inline-controls">
			<div class="whatdo">
				{ready ? room.result || 'Rock, paper, scissors...' : 'Rock, paper, scissors, shoot!'}
			</div>
			{battle.ended ? (
				<p>
					<button class="button" disabled={!ready} onClick={() => room.startMatch()}>Rematch</button>
				</p>
			) : (
				<div class="movecontrols">
					<div class="movemenu">
						{room.moves.map(move => <button
							key={move} class={`movebutton type-${zarelBattleMoves[move].color}`} disabled={!ready}
							onClick={() => room.chooseMove(move)}
						>
							{move}<br />
							<small class="type">{zarelBattleMoves[move].type}</small> {}
							<small class="pp">1/1</small>
						</button>)}
					</div>
				</div>
			)}
		</div>;
	}
}

PS.addRoomType(ZarelBattlePanel);
