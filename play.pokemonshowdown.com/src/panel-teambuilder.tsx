/**
 * Teambuilder panel
 *
 * @author Guangcong Luo <guangcongluo@gmail.com>
 * @license AGPLv3
 */

import preact from "../js/lib/preact";
import { PS, PSRoom, type RoomID, type Team } from "./client-main.ts";
import { PSPanelWrapper, PSRoomPanel } from "./panels.tsx";
import { FormatDropdown } from "./panel-mainmenu.tsx";
import { PSTeambuilder, TeamBox } from "./panel-teamdropdown.tsx";
import { Dex, PSUtils, TL, toID, type ID } from "./battle-dex.ts";
import { Teams } from "./battle-teams.ts";
import { BattleLog } from "./battle-log.ts";
import { TeamEditorState } from "./battle-team-editor.tsx";

const ADD_FORMAT_FOLDER_VALUE = '+';
const ADD_FOLDER_VALUE = '++';
const TEAM_RENDER_BATCH = 50;
const TEAM_ROW_HEIGHT_ESTIMATE = 53;

export class TeambuilderRoom extends PSRoom {
	readonly DEFAULT_FORMAT = Dex.modid;

	/**
	 * - `""` - all
	 * - `"gen[NUMBER][ID]"` - format folder
	 * - `"gen[NUMBER]"` - uncategorized gen folder
	 * - `"[ID]/"` - folder
	 * - `"/"` - not in folder
	 */
	curFolder = '';
	curFolderKeep = '';
	searchTerms: string[] = [];
	exportMode: boolean | 'partial' = false;
	exportReadable = false;
	exportCode: string | null = null;
	exportDirty = false;
	exportKey = 0;
	pendingTeamScrollRestore: { key: string, top: number } | null = null;
	openChatZarel = false;

	openGreeting() {
		this.openChatZarel = true;
		this.curFolder = '';
		if (!this.exportDirty) this.setExportMode(false);
		this.update(null);
	}

	preserveTeamScroll(team: Team | undefined, elem?: HTMLElement | null) {
		if (!team?.key || !elem) return;
		this.pendingTeamScrollRestore = {
			key: team.key,
			top: elem.getBoundingClientRect().top,
		};
	}

	override clientCommands = this.parseClientCommands({
		'newteam'(target) {
			const isBox = ` ${target} `.includes(' box ');
			const team = this.createTeam(null, isBox);
			if (` ${target} `.includes(' bottom ')) {
				PS.teams.push(team);
			} else {
				PS.teams.unshift(team);
			}
			PS.teams.save();
			this.update(null);
			PS.join(`team-${team.urlKey}` as RoomID);
		},
		'deleteteam'(target) {
			const team = PS.teams.byKey[target];
			if (!team) return this.errorReply(TL`Team not found: ${target}`);

			PS.teams.delete(team);
			PS.teams.save();
			this.update(null);
		},
		'copyteam'(target, cmd, elem) {
			const team = PS.teams.byKey[target];
			if (!team) return this.errorReply(TL`Team not found: ${target}`);

			const teamElem = elem?.closest('li')?.querySelector<HTMLElement>('a.team');
			this.preserveTeamScroll(team, teamElem);
			TeamEditorState.copyTeam(team);

			PS.update();
			this.update(null);
		},
		'pasteteamabove,moveteamabove'(target, cmd, elem) {
			const team = PS.teams.byKey[target];
			if (target !== '-' && !team) return this.errorReply(TL`Team not found: ${target}`);

			const index = team ? PS.teams.list.indexOf(team) : PS.teams.list.length;
			const folder = this.curFolder?.endsWith('/') ? this.curFolder.slice(0, -1) : '';
			const teams = TeamEditorState.pasteTeam(index, cmd === 'moveteamabove', folder);
			this.preserveTeamScroll(teams?.[0], elem);
			PS.teams.save();

			PS.update();
			this.update(null);
		},
		'undeleteteam'() {
			PS.teams.undelete();
			PS.teams.save();
			this.update(null);
		},
		'backup'() {
			this.setExportMode(!this.exportMode);
			this.update(null);
		},
		'createfolder'(name, cmd, elem) {
			if (!name) {
				PS.prompt(TL`Folder name?`, { parentElem: elem, okButton: TL`[Create]` }).then(newName => {
					newName = (newName || '').trim();
					if (!newName) return;

					this.send(`/createfolder ${newName}`, elem);
				});
				return;
			}

			if (name.includes('/') || name.includes('\\')) {
				this.errorReply(TL`Names can't contain slashes, since they're used as a folder separator.`);
				name = name.replace(/[\\/]/g, '');
			}
			if (name.includes('|')) {
				this.errorReply(TL`Names can't contain the character |, since they're used for storing teams.`);
				name = name.replace(/\|/g, '');
			}

			this.curFolderKeep = `${name}/`;
			this.curFolder = `${name}/`;
			this.resetExport();
			this.update(null);
		},
		'renamefolder'(name) {
			if (!name) return this.errorReply(TL`New name required`);
			if (!this.curFolder.endsWith('/')) return this.errorReply(TL`Not in a folder`);

			if (name.includes('/') || name.includes('\\')) {
				PS.alert(TL`Names can't contain slashes, since they're used as a folder separator.`);
				name = name.replace(/[\\/]/g, '');
			}
			if (name.includes('|')) {
				PS.alert(TL`Names can't contain the character |, since they're used for storing teams.`);
				name = name.replace(/\|/g, '');
			}

			const oldFolder = this.curFolder.slice(0, -1);
			for (const team of PS.teams.list) {
				if (team.folder !== oldFolder) continue;
				team.folder = name;
			}
			if (this.curFolderKeep === this.curFolder) this.curFolderKeep = `${name}/`;
			this.curFolder = `${name}/`;
			this.resetExport();
			PS.teams.save();
			this.update(null);
		},
		'deletefolder'() {
			if (!this.curFolder.endsWith('/')) return this.errorReply(TL`Not in a folder`);

			const oldFolder = this.curFolder.slice(0, -1);
			for (const team of PS.teams.list) {
				if (team.folder !== oldFolder) continue;
				team.folder = '';
			}
			if (this.curFolderKeep === this.curFolder) this.curFolderKeep = '';
			this.curFolder = '';
			this.resetExport();
			PS.teams.save();
			this.update(null);
		},
		'convertfoldertoprefix'() {
			if (!this.curFolder.endsWith('/')) return this.errorReply(TL`Not in a folder`);

			const oldFolder = this.curFolder.slice(0, -1);
			for (const team of PS.teams.list) {
				if (team.folder !== oldFolder) continue;
				team.folder = '';
				team.name = `${oldFolder} ${team.name}`;
			}
			if (this.curFolderKeep === this.curFolder) this.curFolderKeep = '';
			this.curFolder = '';
			this.resetExport();
			PS.teams.save();
			this.update(null);
		},
	});
	override sendDirect(msg: string): void {
		PS.alert(TL`Unrecognized command: ${msg}`);
	}

	setExportMode(exportMode: boolean) {
		const partial = this.searchTerms.length || this.curFolder ? 'partial' : true;
		const newExportMode = exportMode ? partial : false;

		if (newExportMode === this.exportMode) return;
		this.exportMode = newExportMode;
		this.exportReadable = false;
		this.exportCode = null;
		this.exportDirty = false;
		this.exportKey++;
	}
	resetExport() {
		if (!this.exportMode) return;
		this.exportMode = this.searchTerms.length || this.curFolder ? 'partial' : true;
		this.exportCode = null;
		this.exportDirty = false;
		this.exportKey++;
	}
	createTeam(copyFrom?: Team | null, isBox = false): Team {
		if (copyFrom) {
			return PS.teams.create({
				name: `Copy of ${copyFrom.name}`,
				format: copyFrom.format,
				folder: copyFrom.folder,
				packedTeam: copyFrom.packedTeam,
				isBox: copyFrom.isBox,
			});
		} else {
			const format = this.curFolder && !this.curFolder.endsWith('/') ? this.curFolder as ID : this.DEFAULT_FORMAT;
			const folder = this.curFolder.endsWith('/') ? this.curFolder.slice(0, -1) : '';
			return PS.teams.create({
				name: `${isBox ? "Box" : "Untitled"} ${PS.teams.list.length + 1}`,
				format,
				folder,
				packedTeam: '',
				isBox,
			});
		}
	}
	updateSearch = (value: string) => {
		this.searchTerms = PSTeambuilder.parseSearchTerms(value);
		this.resetExport();
	};
}

class TeambuilderPanel extends PSRoomPanel<TeambuilderRoom> {
	static readonly id = 'teambuilder';
	static readonly routes = ['teambuilder'];
	static readonly Model = TeambuilderRoom;
	static readonly icon = <i class="fa fa-pencil-square-o" aria-hidden></i>;
	static readonly title = 'Teambuilder';
	static getTitle() {
		return TL`Teambuilder`;
	}
	mobileFormatFolderButton: HTMLButtonElement | null = null;
	backupCopiedTimeout: Timeout | null = null;
	teamList: Team[] = [];
	teamListFocusIndex = -1;
	/** number of rows actually rendered */
	teamRenderLimit = TEAM_RENDER_BATCH;
	teamRowCount = 0;
	teamListFilter = '';
	resetTeamScroll = false;
	teamFocusScrollPending = false;
	teamScrollFrame = 0;
	override componentDidMount() {
		super.componentDidMount();
		this.props.room.onParentKeyDown = this.keyDownFind;
	}
	override componentDidUpdate() {
		super.componentDidUpdate();
		const room = this.props.room;
		if (room.openChatZarel) {
			room.openChatZarel = false;
			this.resetTeamScroll = true;
			const greeting = this.base?.querySelector<HTMLDetailsElement>('details.mini-window');
			if (greeting) greeting.open = true;
		}
		if (this.resetTeamScroll) {
			this.resetTeamScroll = false;
			const pane = this.base?.querySelector('.teampane');
			if (pane) pane.scrollTop = 0;
		}
		this.handleTeamScroll();
		const scrollFocus = this.teamFocusScrollPending;
		this.teamFocusScrollPending = false;
		const restore = room.pendingTeamScrollRestore;
		if (!restore) {
			if (scrollFocus && this.teamListFocusIndex >= 0) {
				this.base?.querySelector('.teamlist li.keyboard-focus .team')?.scrollIntoView({ block: 'nearest' });
			}
			return;
		}
		room.pendingTeamScrollRestore = null;

		const teamElem = this.base!.querySelector<HTMLAnchorElement>(`#teambuilder-team-${restore.key}`);
		if (!teamElem) return;
		const dy = teamElem.getBoundingClientRect().top - restore.top;
		if (!dy) return;
		const teamPane = teamElem.closest<HTMLElement>('.teampane');
		if (teamPane) {
			teamPane.scrollTop += dy;
		} else {
			window.scrollBy(0, dy);
		}
	}
	override componentWillUnmount() {
		super.componentWillUnmount();
		this.props.room.onParentKeyDown = null;
		if (this.backupCopiedTimeout) clearTimeout(this.backupCopiedTimeout);
		if (this.teamScrollFrame) cancelAnimationFrame(this.teamScrollFrame);
	}
	handleTeamScroll = () => {
		if (this.teamScrollFrame) return;
		this.teamScrollFrame = requestAnimationFrame(() => {
			this.teamScrollFrame = 0;
			this.extendTeamList();
		});
	};
	extendTeamList() {
		const pane = this.base?.querySelector<HTMLElement>('.teampane');
		const spacer = pane?.querySelector<HTMLElement>('.teamlist-spacer');
		if (!pane?.clientHeight || !spacer) return;

		// we want to render up to one screenful below current visible area
		/** distance from top of rendered area to one screenful below current visible area */
		const remaining = pane.getBoundingClientRect().top + pane.clientHeight * 2 - spacer.getBoundingClientRect().top;
		if (remaining < 0) return;
		const extra = Math.max(TEAM_RENDER_BATCH, Math.ceil(remaining / TEAM_ROW_HEIGHT_ESTIMATE));
		const limit = Math.min(this.teamRowCount, this.teamRenderLimit + extra);
		if (limit <= this.teamRenderLimit) return;
		this.teamRenderLimit = limit;
		this.forceUpdate();
	}
	focusTeamList = (ev: FocusEvent) => {
		const row = (ev.target as HTMLElement).closest<HTMLElement>('li[data-teamindex]');
		if (!row || Number(row.dataset.teamindex) < this.teamRenderLimit - 10) return;

		// focus has reached the last ten rows, render another 50
		if (this.teamRenderLimit >= this.teamRowCount) return;
		this.teamRenderLimit = Math.min(this.teamRowCount, this.teamRenderLimit + TEAM_RENDER_BATCH);
		this.forceUpdate();
	};
	getTeamRenderLimit(teams: (Team | null)[]) {
		const room = this.props.room;
		const filter = JSON.stringify([room.curFolder, room.searchTerms]);
		if (filter !== this.teamListFilter) {
			this.teamListFilter = filter;
			this.teamRenderLimit = TEAM_RENDER_BATCH;
			this.resetTeamScroll = true;
		}
		this.teamRowCount = teams.length;
		if (PS.dragging?.type === 'team') this.teamRenderLimit = teams.length;
		const focusedTeam = this.teamList[this.teamListFocusIndex];
		const restoreKey = room.pendingTeamScrollRestore?.key;
		const requiredIndex = Math.max(
			teams.indexOf(focusedTeam),
			restoreKey ? teams.findIndex(team => team?.key === restoreKey) : -1
		);
		this.teamRenderLimit = Math.max(this.teamRenderLimit, requiredIndex + TEAM_RENDER_BATCH);
		return Math.min(this.teamRenderLimit, teams.length);
	}
	clickFolder = (e: MouseEvent) => {
		const room = this.props.room;
		let elem = e.target as HTMLElement | null;
		let folder: string | null = null;
		while (elem) {
			if (elem.getAttribute('data-href')) {
				return;
			}
			if (elem.className === 'selectFolder') {
				folder = elem.getAttribute('data-value') || '';
				break;
			}
			if (elem.className === 'folderlist') {
				return;
			}
			elem = elem.parentElement;
		}
		if (folder === null) return;
		e.preventDefault();
		e.stopImmediatePropagation();
		if (folder === ADD_FOLDER_VALUE) {
			room.send(`/createfolder`, elem);
			return;
		}
		room.curFolder = folder;
		room.resetExport();
		this.forceUpdate();
	};
	addFormatFolder = (ev: Event) => {
		const room = this.props.room;
		const button = ev.currentTarget as HTMLButtonElement;
		const folder = toID(button.value);
		if (!folder) return;
		room.curFolderKeep = folder;
		room.curFolder = folder;
		room.resetExport();
		button.value = '';
		this.forceUpdate();
	};
	changeMobileFolder = (ev: Event) => {
		const room = this.props.room;
		const select = ev.currentTarget as HTMLSelectElement;
		const value = select.value;
		if (value === ADD_FOLDER_VALUE) {
			select.value = room.curFolder;
			setTimeout(() => {
				room.send(`/createfolder`, select);
			});
			return;
		}
		if (value === ADD_FORMAT_FOLDER_VALUE) {
			select.value = room.curFolder;
			const button = this.mobileFormatFolderButton;
			if (!button) return;
			setTimeout(() => {
				PS.join('formatdropdown' as RoomID, { parentElem: button });
			});
			return;
		}
		room.curFolder = value;
		room.resetExport();
		this.forceUpdate();
	};
	/** undefined: not dragging, null: dragging a new team */
	getDraggedTeam(ev: DragEvent): Team | number | null {
		if (PS.dragging?.type === 'team') return PS.dragging.team;

		const dataTransfer = ev.dataTransfer;
		if (!dataTransfer) return null;

		PS.dragging = { type: '?' };
		console.log(`dragging: ${dataTransfer.types as any} | ${[...dataTransfer.files]?.map(file => file.name) as any}`);
		if (!dataTransfer.types.includes?.('Files')) return null;
		// MDN says files will be empty except on a Drop event, but the spec says no such thing
		// in practice, Chrome gives this info but Firefox doesn't
		if (dataTransfer.files[0] && !dataTransfer.files[0].name.endsWith('.txt')) return null;

		// We're dragging a file! It might be a team!
		PS.dragging = {
			type: 'team',
			team: 0,
			folder: null,
		};
		return PS.dragging.team;
	}
	dragEnterTeam = (ev: DragEvent) => {
		const draggedTeam = this.getDraggedTeam(ev);
		if (draggedTeam === null) return;

		const value = (ev.currentTarget as HTMLElement)?.getAttribute('data-teamkey');
		const team = value ? PS.teams.byKey[value] : null;
		if (!team || team === draggedTeam) return;

		const iOver = PS.teams.list.indexOf(team);
		if (typeof draggedTeam === 'number') {
			if (iOver >= draggedTeam) (PS.dragging as any).team = iOver + 1;
			(PS.dragging as any).team = iOver;
			this.forceUpdate();
			return;
		}

		const iDragged = PS.teams.list.indexOf(draggedTeam);
		if (iDragged < 0 || iOver < 0) return; // shouldn't happen

		PS.teams.list.splice(iDragged, 1);
		// by coincidence, splicing into iOver works in both directions
		// before: Dragged goes before Over, splice at i
		// after: Dragged goes after Over, splice at i - 1 + 1
		PS.teams.list.splice(iOver, 0, draggedTeam);
		this.forceUpdate();
	};
	dragStartTeam = () => {
		this.forceUpdate();
	};
	dragEndTeam = () => {
		PS.dragging = null;
		this.forceUpdate();
	};
	dragEnterFolder = (ev: DragEvent) => {
		const value = (ev.currentTarget as HTMLElement)?.getAttribute('data-value') || null;
		if (value === null || PS.dragging?.type !== 'team') return;
		if (value === '++' || value === '') return;

		PS.dragging.folder = value;
		this.forceUpdate();
	};
	dragLeaveFolder = (ev: DragEvent) => {
		const value = (ev.currentTarget as HTMLElement)?.getAttribute('data-value') || null;
		if (value === null || PS.dragging?.type !== 'team') return;
		if (value === '++' || value === '') return;

		if (PS.dragging.folder === value) PS.dragging.folder = null;
		this.forceUpdate();
	};
	static extractDraggedTeam(ev: DragEvent): Promise<Team | null> | null {
		const file = ev.dataTransfer?.files?.[0];
		if (!file) return null;

		let name = file.name;
		if (name.slice(-4).toLowerCase() !== '.txt') {
			// PS.alert(`Your file "${file.name}" is not a valid team. Team files are ".txt" files.`);
			return null;
		}
		name = name.slice(0, -4);

		return file.text?.()?.then(result => {
			let sets;
			try {
				sets = Teams.import(result);
			} catch {
				PS.alert(TL`Your file "${file.name}" is not a valid team.`);
				return null;
			}
			let format = '';
			const bracketIndex = name.indexOf(']');
			let isBox = false;
			if (bracketIndex >= 0) {
				format = name.slice(1, bracketIndex);
				if (!format.startsWith('gen')) format = 'gen6' + format;
				if (format.endsWith('-box')) {
					format = format.slice(0, -4);
					isBox = true;
				}
				name = name.slice(bracketIndex + 1).trim();
			}
			return PS.teams.create({
				name,
				format: format as ID,
				folder: '',
				packedTeam: Teams.pack(sets),
				isBox,
			});
		});
	}
	static addDraggedTeam(ev: DragEvent, folder?: string) {
		let index: number = (PS.dragging as any)?.team;
		if (typeof index !== 'number') index = 0;
		return this.extractDraggedTeam(ev)?.then(team => {
			if (!team) {
				return;
			}
			if (folder?.endsWith('/')) {
				team.folder = folder.slice(0, -1);
			} else if (folder) {
				team.format = folder as ID;
			}
			PS.teams.spliceIn(index, [team]);
			PS.teams.save();
			PS.join('teambuilder' as RoomID);
			PS.update();
		});
	}
	dropFolder = (ev: DragEvent) => {
		const value = (ev.currentTarget as HTMLElement)?.getAttribute('data-value') || null;
		if (value === null || PS.dragging?.type !== 'team') return;
		if (value === '++' || value === '') return;

		PS.dragging.folder = null;
		let team = PS.dragging.team;

		if (typeof team === 'number') {
			TeambuilderPanel.addDraggedTeam(ev, value);
			return;
		}

		if (value.endsWith('/')) {
			team.folder = value.slice(0, -1);
		} else {
			team.format = value as ID;
		}
		PS.teams.save();
		ev.stopImmediatePropagation();
		this.forceUpdate();
	};
	static handleDrop(ev: DragEvent) {
		let draggingTeam = false;
		if (PS.dragging?.type === 'team' && typeof PS.dragging?.team === 'object') {
			PS.teams.save();
			draggingTeam = true;
		}
		return !!this.addDraggedTeam(ev, (PS.rooms['teambuilder'] as TeambuilderRoom)?.curFolder) || draggingTeam;
	}
	updateSearch = (ev: Event) => {
		const target = ev.currentTarget as HTMLInputElement;
		this.props.room.updateSearch(target.value);
		this.teamListFocusIndex = this.props.room.searchTerms.length ? 0 : -1;
		this.teamFocusScrollPending = true;
		this.forceUpdate();
	};
	blurSearch = () => {
		this.teamListFocusIndex = -1;
		this.forceUpdate();
	};
	keyDownFind = (ev: KeyboardEvent) => {
		if (ev.defaultPrevented || ev.isComposing) return;
		if (!(ev.ctrlKey || ev.metaKey) || ev.altKey || ev.shiftKey || ev.keyCode !== 70) return;
		const search = this.base?.querySelector<HTMLInputElement>('input[type="search"]');
		if (!search || document.activeElement === search) return;
		search.focus();
		search.select();
		return false;
	};
	keyDownSearch = (ev: KeyboardEvent) => {
		if (ev.shiftKey || ev.ctrlKey || ev.altKey || ev.metaKey || ev.isComposing) return;
		if (ev.keyCode === 38) { // up
			const minIndex = this.props.room.searchTerms.length && this.teamList.length ? 0 : -1;
			this.teamListFocusIndex = Math.max(this.teamListFocusIndex - 1, minIndex);
			this.teamFocusScrollPending = true;
			this.forceUpdate();
			ev.preventDefault();
		} else if (ev.keyCode === 40) { // down
			this.teamListFocusIndex = Math.min(this.teamListFocusIndex + 1, this.teamList.length - 1);
			this.teamFocusScrollPending = true;
			this.forceUpdate();
			ev.preventDefault();
		} else if (ev.keyCode === 13) { // enter
			ev.preventDefault();
			ev.stopImmediatePropagation();
			const team = this.teamList[this.teamListFocusIndex];
			if (!team) return;
			PS.join(`team-${team.urlKey}` as RoomID);
		}
	};
	changeExportReadable = (ev: Event) => {
		const room = this.props.room;
		room.exportReadable = (ev.currentTarget as HTMLInputElement).checked;
		room.resetExport();
		if (this.backupCopiedTimeout) {
			clearTimeout(this.backupCopiedTimeout);
			this.backupCopiedTimeout = null;
		}
		this.forceUpdate();
	};
	updateExportDirty = (ev: Event) => {
		const room = this.props.room;
		const exportDirty = (ev.currentTarget as HTMLTextAreaElement).value !== room.exportCode;
		if (exportDirty === room.exportDirty) return;
		room.exportDirty = exportDirty;
		this.forceUpdate();
	};
	copyBackup = () => {
		const textbox = this.base!.querySelector<HTMLTextAreaElement>('textarea[name="import"]');
		if (!textbox) return;
		textbox.select();
		document.execCommand('copy');
		if (this.backupCopiedTimeout) clearTimeout(this.backupCopiedTimeout);
		this.backupCopiedTimeout = setTimeout(() => {
			this.backupCopiedTimeout = null;
			this.forceUpdate();
		}, 3000);
		this.forceUpdate();
	};
	renderFolder(value: string) {
		const { room } = this.props;
		const cur = room.curFolder === value;
		let children;
		const folderOpenIcon = cur ? 'fa-folder-open' : 'fa-folder';
		if (value.endsWith('/')) {
			// folder
			children = [
				<i class={`fa ${folderOpenIcon}${value === '/' ? '-o' : ''}`}></i>,
				value.slice(0, -1) || TL`(uncategorized)`,
			];
		} else if (value === '') {
			children = [
				<em>{TL`(all)`}</em>,
			];
		} else if (value === '++') {
			children = [
				<i class="fa fa-plus" aria-hidden></i>,
				<em>{TL`[(add folder)]`}</em>,
			];
		} else {
			children = [
				<i class={`fa ${folderOpenIcon}-o`}></i>,
				value.slice(4) || TL`(uncategorized)`,
			];
		}

		// folders were <div>s rather than <button>s because in theory it has
		// less weird interactions with HTML5 drag-and-drop (looking at Firefox)
		// modern browsers don't seem to have these bugs, so we're going to make
		// them buttons for now
		const active = (PS.dragging as any)?.folder === value ? ' active' : '';
		if (cur) {
			return <div
				class="folder cur" data-value={value}
				onDragEnter={this.dragEnterFolder} onDragLeave={this.dragLeaveFolder} onDrop={this.dropFolder}
			>
				<div class="folderhack3">
					<div class="folderhack1"></div><div class="folderhack2"></div>
					<button class={`selectFolder${active}`} data-value={value}>{children}</button>
				</div>
			</div>;
		}
		return <div
			class="folder" data-value={value}
			onDragEnter={this.dragEnterFolder} onDragLeave={this.dragLeaveFolder} onDrop={this.dropFolder}
		>
			<button class={`selectFolder${active}`} data-value={value}>{children}</button>
		</div>;
	}
	saveExport = (e: MouseEvent) => {
		const value = this.base!.querySelector<HTMLTextAreaElement>('textarea[name="import"]')?.value;
		if (!value) return alert('Textarea not found');
		if (this.props.room.exportMode !== true) return alert('Wrong export mode');

		const teams = PSTeambuilder.importTeamBackup(value);
		const uploadedTeams: { [teamid: number]: Team | undefined } = {};
		for (const team of PS.teams.list) {
			if (team.teamid) uploadedTeams[team.teamid] = team;
		}
		PS.teams.clear();
		for (const team of teams) {
			const uploadedTeam = team.teamid ? uploadedTeams[team.teamid] : null;
			if (uploadedTeam?.uploaded) {
				team.uploaded = uploadedTeam.uploaded;
				team.uploaded.notLoaded = PS.teams.isUnloadedTeam(team.packedTeam);
			}
			if (uploadedTeam?.uploadedPackedTeam !== undefined) {
				team.uploadedPackedTeam = uploadedTeam.uploadedPackedTeam;
			}
			PS.teams.push(team);
		}
		// TODO: say what changed

		const room = this.props.room;
		room.exportMode = false;
		PS.teams.save();
		room.update(null);
	};
	renameFolder = (ev: MouseEvent) => {
		const { room } = this.props;
		const oldFolder = room.curFolder.slice(0, -1);
		const elem = ev.currentTarget as HTMLElement;
		ev.stopImmediatePropagation();
		ev.preventDefault();
		PS.prompt(TL`Rename \`\`${oldFolder}\`\` to?`, { defaultValue: oldFolder, okButton: TL`[Rename]`, parentElem: elem }).then(name => {
			name = (name || '').trim();
			if (!name) return;
			if (name === oldFolder) return;

			room.send(`/renamefolder ${name}`, elem);
		});
	};
	promptDeleteFolder = (ev: MouseEvent) => {
		const { room } = this.props;
		const oldFolder = room.curFolder.slice(0, -1);
		const elem = ev.currentTarget as HTMLElement;
		ev.stopImmediatePropagation();
		ev.preventDefault();
		PS.confirm(TL`Delete \`\`${oldFolder}\`\`? (doesn't delete teams)`, {
			okButton: TL`[Delete]`, otherButtons: <button class="button" data-cmd="/closeand /inopener /convertfoldertoprefix">{TL`[Convert to prefix]`}</button>,
			parentElem: elem,
		}).then(result => {
			if (result) room.send(`/deletefolder`, elem);
		});
	};
	getFolderList() {
		const room = this.props.room;
		// The folder list isn't actually saved anywhere:
		// it's regenerated anew from the team list every time.

		// (This is why folders you create will automatically disappear
		// if you leave them without adding anything to them.)

		const folderTable: { [folder: string]: 1 | undefined } = { '': 1 };
		const folders: string[] = [];
		for (const team of PS.teams.list) {
			const folder = team.folder;
			if (folder && !(`${folder}/` in folderTable)) {
				folders.push(`${folder}/`);
				folderTable[`${folder}/`] = 1;
				if (!('/' in folderTable)) {
					folders.push('/');
					folderTable['/'] = 1;
				}
			}

			const format = team.format || room.DEFAULT_FORMAT;
			if (!(format in folderTable)) {
				folders.push(format);
				folderTable[format] = 1;
			}
		}
		if (room.curFolderKeep.endsWith('/') || room.curFolder.endsWith('/')) {
			if (!('/' in folderTable)) {
				folders.push('/');
				folderTable['/'] = 1;
			}
		}
		if (!(room.curFolderKeep in folderTable)) {
			folderTable[room.curFolderKeep] = 1;
			folders.push(room.curFolderKeep);
		}
		if (!(room.curFolder in folderTable)) {
			folderTable[room.curFolder] = 1;
			folders.push(room.curFolder);
		}

		PSUtils.sortBy(folders, folder => [
			folder.endsWith('/') ? 10 : -parseInt(folder.charAt(3), 10),
			folder,
		]);

		return folders;
	}
	renderFolderList() {
		const folders = this.getFolderList();
		let renderedFormatFolders = [
			<div class="foldersep"></div>,
			<div class="folder"><button
				name="format" value="" data-selecttype="teambuilder"
				class="selectFolder" data-href="/formatdropdown" onChange={this.addFormatFolder}
			>
				<i class="fa fa-plus" aria-hidden></i><em>{TL`[(add format folder)]`}</em>
			</button></div>,
		];

		let renderedFolders: preact.ComponentChild[] = [];

		/** 0 = folder, 1-9 = format generation */
		let gen = -1;
		for (let format of folders) {
			const newGen = format.endsWith('/') ? 0 : parseInt(format.charAt(3), 10);
			if (gen !== newGen) {
				gen = newGen;
				if (gen === 0) {
					renderedFolders.push(...renderedFormatFolders);
					renderedFormatFolders = [];
					renderedFolders.push(<div class="foldersep"></div>);
					renderedFolders.push(<div class="folder"><h3>{TL`Folders`}</h3></div>);
				} else {
					renderedFolders.push(<div class="folder"><h3>{TL`Gen ${gen}`}</h3></div>);
				}
			}
			renderedFolders.push(this.renderFolder(format));
		}
		renderedFolders.push(...renderedFormatFolders);

		return <div class="folderlist" onClick={this.clickFolder}>
			<div class="folderlistbefore"></div>

			{this.renderFolder('')}
			{renderedFolders}
			<div class="foldersep"></div>
			{this.renderFolder('++')}

			<div class="folderlistafter"></div>
		</div>;
	}
	renderFolderTitle() {
		const { curFolder } = this.props.room;
		if (window.innerWidth >= 650) {
			// desktop version
			if (!curFolder) return TL`All teams`;
			if (curFolder === '/') {
				return <><i class="fa fa-folder-open-o" aria-hidden></i> {TL`Teams not in any folders`}</>;
			}
			if (curFolder.endsWith('/')) {
				return <><i class="fa fa-folder-open" aria-hidden></i> {curFolder.slice(0, -1)}</>;
			}
			return <><i class="fa fa-folder-open-o" aria-hidden></i> {curFolder}</>;
		}

		// mobile version, with folder selector
		const renderedFolders: preact.ComponentChild[] = [];
		const formatGroups: { [gen: number]: preact.ComponentChild[] | undefined } = {};
		const gens: number[] = [];

		for (const folder of this.getFolderList()) {
			if (folder.endsWith('/')) {
				renderedFolders.push(
					<option value={folder}>{folder.slice(0, -1) || TL`Teams not in any folders`}</option>
				);
			} else {
				const gen = parseInt(folder.charAt(3), 10);
				const group = formatGroups[gen] || (formatGroups[gen] = []);
				if (!group.length) gens.push(gen);
				group.push(
					<option value={folder}>
						{BattleLog.formatName(folder)}{folder.length <= 4 ? ` ${TL`(uncategorized)`}` : ''}
					</option>
				);
			}
		}

		return <>
			<select class="select teambuilder-folder-select" value={curFolder} onChange={this.changeMobileFolder}>
				<option value="">{TL`All teams`}</option>
				{gens.map(gen => (
					<optgroup label={TL`Gen ${gen}`}>
						{formatGroups[gen]}
					</optgroup>
				))}
				<option value={ADD_FORMAT_FOLDER_VALUE}>{TL`[(add format folder)]`}</option>
				{renderedFolders.length ? <optgroup label={TL`Folders`}>{renderedFolders}</optgroup> : null}
				<option value={ADD_FOLDER_VALUE}>{TL`[(add folder)]`}</option>
			</select>
			<button
				name="format" value="" data-selecttype="teambuilder"
				class="teambuilder-format-folder-source" data-href="/formatdropdown" onChange={this.addFormatFolder}
				tabIndex={-1} aria-hidden
				ref={el => { this.mobileFormatFolderButton = el; }}
			></button>
		</>;
	}
	cancelClipboard = () => {
		TeamEditorState.clipboard = null;
		this.forceUpdate();
	};

	renderTeamPane() {
		const room = this.props.room;

		/** the null team is for a placeholder for a possible team being dragged
		 *  in from the computer, or an undelete button for a deleted team */
		const teams: (Team | null)[] = PS.teams.list.slice();
		let isDragging = false;
		if (PS.dragging?.type === 'team' && typeof PS.dragging.team === 'number') {
			teams.splice(PS.dragging.team, 0, null);
			isDragging = true;
		} else if (PS.teams.deletedTeams.length) {
			const undeleteIndex = PS.teams.deletedTeams[PS.teams.deletedTeams.length - 1][1];
			teams.splice(undeleteIndex, 0, null);
		}

		let folderTeams = teams;
		let filterFolder = '';
		let newTeamLabel = TL`[New team]`;
		if (room.curFolder.endsWith('/')) {
			filterFolder = room.curFolder.slice(0, -1);
			folderTeams = teams.filter(team => !team || team.folder === filterFolder);
			newTeamLabel = TL`[New team in folder]`;
		} else if (room.curFolder) {
			const format = room.curFolder;
			folderTeams = teams.filter(team => !team || team.format === format);
			if (format !== Dex.modid) newTeamLabel = TL`[New ${BattleLog.formatName(format)} team]`;
		}

		const filteredTeams = PSTeambuilder.searchTeams(folderTeams, room.searchTerms);
		this.teamList = filteredTeams.filter((team): team is Team => !!team);
		this.teamListFocusIndex = Math.min(this.teamListFocusIndex, this.teamList.length - 1);
		const focusedTeam = this.teamList[this.teamListFocusIndex];

		const greeting = !room.curFolder && <TeambuilderGreeting />;
		if (room.exportMode) {
			const exportedTeams = filteredTeams.filter(Boolean) as Team[];
			return <div class="teampane">
				{greeting}
				<p>
					<button data-cmd="/backup" class="button">
						<i class="fa fa-caret-left" aria-hidden></i> {TL`[Back]`}
					</button> {}
					<button class={`button${this.backupCopiedTimeout ? ' cur' : ''}`} onClick={this.copyBackup}>
						<i class={`fa fa-${this.backupCopiedTimeout ? 'check' : 'copy'}`} aria-hidden></i> {}
						{this.backupCopiedTimeout ? TL`Copied!` : TL`[Copy]`}
					</button> {}
					{room.exportMode !== true && <button class="button" disabled>
						<i class="fa fa-save" aria-hidden></i> {TL`(can't save partial exports)`}
					</button>}
					{room.exportMode === true && <button
						onClick={this.saveExport} class={`button${room.exportDirty ? ' notifying' : ''}`}
					>
						<i class="fa fa-save" aria-hidden></i> {TL`[Save changes]`}
					</button>}
					{} <label class="checkbox inline">
						<input
							name="readable" type="checkbox" checked={room.exportReadable}
							onChange={this.changeExportReadable}
						/> Readable
					</label>
				</p>
				<textarea
					name="import" key={room.exportKey}
					class="textbox" style="margin-right: 8px; height: calc(100% - 58px); width: calc(100% - 8px)"
					defaultValue={(room.exportCode ??= PSTeambuilder.exportTeamBackup(exportedTeams, room.exportReadable))}
					onInput={this.updateExportDirty}
				/>
			</div>;
		}

		const clipboard = window.TeamEditorState ? TeamEditorState.clipboard : null;
		const clipboardTeams = clipboard?.teams;
		const total = folderTeams.filter(Boolean).length;
		const renderLimit = this.getTeamRenderLimit(filteredTeams);
		return <div class="teampane" onScroll={this.handleTeamScroll}>
			{window.TeamEditorState && TeamEditorState.renderClipboard(this.cancelClipboard)}
			{greeting}
			<h2>
				<span class="teambuilder-folder-title">
					{this.renderFolderTitle()} {}
					<small>({room.searchTerms.length ? TL`${this.teamList.length} of ${total}` : total})</small>
				</span>
				{filterFolder && <>
					<button class="button small" style="margin-left:5px" onClick={this.renameFolder}>
						<i class="fa fa-pencil" aria-hidden></i> {TL`[Rename]`}
					</button> {}
					<button class="button small" style="margin-left:5px" onClick={this.promptDeleteFolder}>
						<i class="fa fa-times" aria-hidden></i> {TL`[Remove]`}
					</button>
				</>}
			</h2>
			<p>
				<button data-cmd="/newteam" class="button big">
					<i class="fa fa-plus-circle" aria-hidden></i> {}
					{newTeamLabel}
				</button> {}
				<button data-cmd="/newteam box" class="button">
					<i class="fa fa-archive" aria-hidden></i> {TL`[New box]`}
				</button>
				<input
					type="search" class="textbox autofocus" placeholder={TL`Search teams`}
					aria-label={TL`Search teams`} aria-controls="teambuilder-teamlist"
					aria-activedescendant={focusedTeam ? `teambuilder-team-${focusedTeam.key}` : undefined}
					style="margin-left:5px;" onInput={this.updateSearch}
					onKeyDown={this.keyDownSearch} onBlur={this.blurSearch}
				></input>
			</p>
			<div role="group" id="teambuilder-teamlist"><ul class="teamlist" onFocus={this.focusTeamList}>
				{!teams.length ? (
					<li><em>{TL`you have no teams lol`}</em></li>
				) : !filteredTeams.length && room.searchTerms.length ? (
					<li><em>{TL`you have no teams matching {TEXT}`.split(/(\{TEXT\})/).map(
						part => part === '{TEXT}' ? <code>{room.searchTerms.join(", ")}</code> : part
					)}</em></li>
				) : !filteredTeams.length ? (
					<li><em>{TL`you have no teams in this folder`}</em></li>
				) : filteredTeams.slice(0, renderLimit).map((team, index) => team ? (
					<li
						key={team.key} data-teamkey={team.key} data-teamindex={index}
						aria-posinset={isDragging ? undefined : index + 1}
						aria-setsize={isDragging ? undefined : filteredTeams.length + (clipboardTeams ? 1 : 0)}
						onDragStart={this.dragStartTeam} onDragEnd={this.dragEndTeam} onDragEnter={this.dragEnterTeam}
						class={`${team === focusedTeam ? 'keyboard-focus ' : ''}${clipboardTeams?.[team.key] ? 'cur ' : ''}${
							PS.dragging?.type === 'team' && PS.dragging.team === team ? 'dragging' : ''
						}`}
					>
						{clipboardTeams && <div>
							<button class="button notifying" data-cmd={`/pasteteamabove ${team.key}`}>
								<i class="fa fa-clipboard" aria-hidden></i> {TL`[Paste copy here]`}
							</button> {}
							<button class="button notifying" data-cmd={`/moveteamabove ${team.key}`} disabled={clipboard.readonly}>
								<i class="fa fa-arrow-right" aria-hidden></i> {TL`[Move here]`}
							</button>
						</div>}
						<TeamBox id={`teambuilder-team-${team.key}`} team={team} /> {}
						<span class="team-controls">
							{clipboardTeams && !clipboardTeams[team.key] && <button data-cmd={`/copyteam ${team.key}`} class="option">
								<i class="fa fa-copy" aria-hidden></i> {TL`[+ Clipboard]`}
							</button>}
							{clipboardTeams?.[team.key] && <button data-cmd={`/copyteam ${team.key}`} class="option">
								<i class="fa fa-times" aria-hidden></i> {TL`[Deselect]`}
							</button>}
							{!clipboardTeams && <button
								data-cmd={`/copyteam ${team.key}`} class="option" aria-label={TL`[Copy/Move]`} title={TL`[Copy/Move]`}
							>
								<i class="fa fa-copy" aria-hidden></i>
							</button>} {}
							{team.uploaded?.private ? (
								<i class="fa fa-cloud gray" title={TL`Uploaded`}></i>
							) : team.uploaded ? (
								<i class="fa fa-globe gray" title={TL`Public`}></i>
							) : team.teamid ? (
								<i class="fa fa-plug message-error" title={TL`Disconnected`}></i>
							) : (
								null
							)} {}
							{!clipboardTeams && !team.uploaded && <button
								data-cmd={`/deleteteam ${team.key}`} class="option"
								aria-label={TL`[Delete]`} title={team.teamid ? TL`[Delete]` : ""}
							>
								<i class="fa fa-trash" aria-hidden></i> {!team.teamid && TL`[Delete]`}
							</button>} {}
						</span>
					</li>
				) : isDragging ? (
					<li key="dragging" role="presentation" aria-hidden="true">
						<div class="team"></div>
					</li>
				) : (
					<li
						key="undelete" data-teamindex={index}
						aria-posinset={index + 1} aria-setsize={filteredTeams.length + (clipboardTeams ? 1 : 0)}
					>
						<button data-cmd="/undeleteteam" class="option">
							<i class="fa fa-undo" aria-hidden></i> {TL`[Undo delete]`}
						</button>
					</li>
				))}
				{renderLimit < filteredTeams.length && <li
					key="spacer" class="teamlist-spacer" role="presentation" aria-hidden="true"
					style={{ height: (filteredTeams.length - renderLimit) * TEAM_ROW_HEIGHT_ESTIMATE, margin: 0, overflowAnchor: 'none' }}
				/>}
				{clipboardTeams && <li
					aria-posinset={isDragging ? undefined : filteredTeams.length + 1}
					aria-setsize={isDragging ? undefined : filteredTeams.length + 1}
				>
					<button class="button notifying" data-cmd="/pasteteamabove -">
						<i class="fa fa-clipboard" aria-hidden></i> {TL`[Paste copy here]`}
					</button> {}
					<button class="button notifying" data-cmd="/moveteamabove -" disabled={clipboard.readonly}>
						<i class="fa fa-arrow-right" aria-hidden></i> {TL`[Move here]`}
					</button>
				</li>}
			</ul></div>
			<p>
				<button data-cmd="/newteam bottom" class="button">
					<i class="fa fa-plus-circle" aria-hidden></i> {}
					{newTeamLabel}
				</button> {}
				<button data-cmd="/newteam box bottom" class="button">
					<i class="fa fa-archive" aria-hidden></i> {TL`[New box]`}
				</button>
			</p>
			<p>
				<button data-cmd="/backup" class="button">
					<i class="fa fa-file-code-o" aria-hidden></i> {}
					{room.searchTerms.length ? TL`[Backup search results]` : room.curFolder ? TL`[Backup folder]` : TL`[Backup]`}
				</button>
			</p>
		</div>;
	}
	override render() {
		const room = this.props.room;

		return <PSPanelWrapper room={room} noScroll>
			<div class="folderpane">
				{this.renderFolderList()}
			</div>
			{this.renderTeamPane()}
		</PSPanelWrapper>;
	}
}

type GreetingResponseID = keyof typeof TeambuilderGreeting.responses;
type GreetingMessage = string | ((name: string) => string);

interface GreetingResponse {
	message: readonly GreetingMessage[];
	replies: readonly { message?: GreetingMessage, next: GreetingResponseID }[];
	challenge?: 'rps' | 'chess';
}

class TeambuilderGreeting extends preact.Component {
	static readonly responses = {
		hello: {
			message: [
				// dumb hack so we don't have to worry about when `formatText` is loaded
				"/html Hi!",
				"/html How was your day?",
			],
			replies: [
				{ message: "I'd say it was pretty good", next: 'good' },
				{ message: "Honestly bro? It sucked", next: 'bad' },
				{ message: "Why am I talking to a teambuilder?", next: 'wtf' },
			],
		},
		good: {
			message: [
				"Mine too!",
				"I've made a lot of improvements to Showdown over the years and I'm working on more, and it's still fun for me.",
			],
			replies: [
				{ message: "Wait. Why am I talking to a teambuilder?", next: 'wtf' },
			],
		},
		bad: {
			message: [
				"Aww, that's too bad. :(",
				"I hope playing on my site will help cheer you up!",
			],
			replies: [
				{ message: "Wait. Why am I talking to a teambuilder?", next: 'wtf' },
			],
		},
		wtf: {
			message: [
				"Hi! I'm Zarel! I made this site.",
				"With a lot of help, of course. Hold on, I made a button for this.",
				`/html <a class="button" href="/credits"><i class="fa fa-info-circle"></i> Credits</a>`,
				"I've made a lot of buttons, actually.",
				`/html <a class="button" href="/changebackground"><i class="fa fa-picture-o"></i> Change background</a>`,
				"Did you know we have a Vertical Tabs layout on desktop now?",
			],
			replies: [
				{
					message: (name: string) => name ? `Nice to meet you, Zarel. I'm ${name}` : "Nice to meet you, Zarel.",
					next: 'meet',
				},
				{ message: "What other changes are you proud of?", next: 'changes' },
				{ message: "Wait, can I put buttons in chat messages too?", next: 'buttons' },
				{ message: "That doesn't answer my question...", next: 'question' },
			],
		},
		meet: {
			message: [
				(name: string) => name ? `Nice to meet you too, ${name}!` : "Nice to meet you too!",
				"Was there anything you wanted to ask me?",
			],
			replies: [
				{ message: "Wait, do I have the conversation initiative? I can control the conversation now?", next: 'initiative' },
				{ message: "What's your favorite pokemon?", next: 'favpokemon' },
				{ message: "What's your favorite food?", next: 'favfood' },
				{ message: "What's your favorite color?", next: 'favcolor' },
				{ message: "What's your favorite Pokémon Showdown feature?", next: 'changes' },
			],
		},
		initiative: {
			message: [
				"Well, you did. You lost the initiative by asking that question.",
				"(Let that be a lesson to you! A lesson useful for your future Pokémon battles!)",
				"Anyway. Now that it's my turn. We're gonna play Rock Paper Scissors!",
				"I'll be Rock!",
			],
			replies: [
				{ message: "Rock", next: 'rock' },
				{ message: "Paper", next: 'paper' },
				{ message: "Scissors", next: 'scissors' },
				{ message: "You can't do this to me! I have free will!", next: 'freewill' },
			],
		},
		favpokemon: {
			message: [
				"A lot of people think it's Meloetta. But Meloetta's actually just the mascot.",
				"My favorite Pokémon is actually Glimmora.",
				"It's got a cool design and also it's got some pretty interesting things that make it useful competitively.",
				"And I just think Rock is a really cool type that gets screwed over by the thing where no Rock moves have good accuracy.",
				"And Rock type special attackers get to sidestep all that with Power Gem. And gems are cool.",
				"Rocks are also really cool in real life. I could name one or two feldspars, if you know what I mean.",
			],
			replies: [
				{ message: "And your favorite food?", next: 'favfood' },
				{ message: "I'm done asking questions. Wanna play Rock Paper Scissors?", next: 'rps' },
			],
		},
		favfood: {
			message: [
				"Blackberries. They're basically candy but healthy!",
				"Scientists don't want you to know this One Weird Trick...",
			],
			replies: [
				{ message: "And your favorite color?", next: 'favcolor' },
				{ message: "I'm done asking questions. Wanna play Rock Paper Scissors?", next: 'rps' },
			],
		},
		favcolor: {
			message: [
				"Teal.",
				"Sometimes I think I like blue more and sometimes I think I like green more.",
				"So of course my favorite color is the one where people argue about whether it's blue or green.",
				"Fun fact: there are some colors that you can see that a computer screen can't display, and they're mostly shades of teal.",
				"Look closely at the green light of a stoplight sometime.",
				"It's not pure green (or people with red-green colorblindness couldn't tell it apart from red).",
				"Instead, it's this brilliant blue-green.",
			],
			replies: [
				{ message: "And your favorite Pokémon Showdown feature?", next: 'changes' },
				{ message: "I'm done asking questions. Wanna play Rock Paper Scissors?", next: 'rps' },
			],
		},
		buttons: {
			message: [
				"Nope, sorry, admin privilege.",
				"You can use links, though. Go ahead and type in ``<<options>>``",
			],
			replies: [
				{ message: "Like this? <<options>>", next: 'options' },
				{ message: "You can't tell me what to do! <<avatars>>! <<login>>! <<faq>>! <<replays>>!", next: 'notoptions' },
			],
		},
		options: {
			message: [
				"Yeah! Like that!",
			],
			replies: [
				{ message: "I heard I could play Rock Paper Scissors with you here?", next: 'rps' },
				{ message: "Wait, you never answered why I was talking to a teambuilder...", next: 'question' },
			],
		},
		notoptions: {
			message: [
				"Oh, you sure showed me, by... clicking on a button that I made...",
			],
			replies: [
				{ message: "Wait, you never answered why I was talking to a teambuilder...", next: 'question' },
				{ message: "I heard I could play Rock Paper Scissors with you here?", next: 'rps' },
			],
		},
		changes: {
			message: [
				"Oh, that's a tough one.",
				"If you upload a custom background, we'll automatically recolor the main menu buttons to match.",
				"It's a tiny feature we've had for over a decade but it's just one of those things that I hope people notice.",
				"There's another one, the thing where you can drag teams between the teambuilder and folders on your computer.",
				"It took so much work to get right and it's not used much but it's such a cool feature to me.",
			],
			replies: [
				{ message: "Wait, you never answered why I was talking to a teambuilder...", next: 'question' },
			],
		},
		question: {
			message: [
				"Look, let's be honest, it just wasn't a very good question.",
				"Why are you talking to a teambuilder? Because you clicked the button for talking to the teambuilder.",
				"You have free will, you know. Here's a button. You could just, like, not click it.",
			],
			replies: [
				{ message: "I just lost the game", next: 'lost' },
			],
		},
		freewill: {
			message: [
				"No you don't.",
			],
			replies: [
				{ message: "I just lost the game", next: 'lost' },
			],
		},
		lost: {
			message: [
				"UGH, now I lost too. This is all your fault.",
			],
			replies: [
				{ message: "How can this be my fault? You made the button!", next: 'fault' },
			],
		},
		fault: {
			message: [
				"Oh so it's my fault you can't refrain from clicking a button? Fine. No more buttons for you!",
			],
			replies: [
				{ message: "Wait! Come back! Let's play rock paper scissors or something!", next: 'rps' },
				{ message: "Bring it on! I really seriously want no more buttons.", next: 'nobuttons' },
			],
		},
		nobuttons: {
			message: [
				"I have bad news for you. The rest of Showdown is full of buttons. You can't escape them.",
				"Look down there. The teambuilder is full of buttons.",
			],
			replies: [],
		},
		rps: {
			message: [
				"Oh, yeah. Let's go! I'll be Rock!",
			],
			replies: [
				{ message: "Rock", next: 'rock' },
				{ message: "Paper", next: 'paper' },
				{ message: "Scissors", next: 'scissors' },
			],
		},
		paper: {
			message: [
				"You win!",
				"Wait. Did... did you just cheat?",
			],
			replies: [
				{ message: "How dare you! I would never!", next: 'realrps' },
				{ message: "You said your choice first! What was I supposed to do?", next: 'realrps' },
				{ message: "I plead the fifth! Fourth! Sixth? The one where I don't have to answer.", next: 'realrps' },
			],
		},
		rock: {
			message: [
				"It's a tie!",
				"Good old Rock. Nothing beats that.",
				"Oh, I know how to make this better.",
			],
			replies: [],
			challenge: 'rps',
		},
		scissors: {
			message: [
				"I win!",
				"I know you didn't intentionally let me win. This is called trust. It's gotten me very far in life.",
				"Oh, I know how to make this better.",
			],
			replies: [],
			challenge: 'rps',
		},
		realrps: {
			message: [
				"Whatever. We're playing for real this time.",
			],
			replies: [],
			challenge: 'rps',
		},
		better: {
			message: [
				"Yeah, fair enough, Rock Paper Scissors is for kids.",
				"Real smart people play chess.",
			],
			replies: [],
			challenge: 'chess',
		},
	} as const;
	log!: BattleLog;
	response: GreetingResponse = TeambuilderGreeting.responses.hello;

	override componentDidMount() {
		this.log = new BattleLog(
			this.base!.querySelector<HTMLDivElement>('.chat-log')!,
			null,
			this.base!.querySelector<HTMLDivElement>('.message-log')!
		);
		this.addResponse();
	}
	override componentWillUnmount() {
		this.log.destroy();
	}

	formatMessage(message: GreetingMessage) {
		return typeof message === 'string' ? message : message(PS.user.named ? PS.user.name : '');
	}
	addResponse() {
		for (const message of this.response.message) {
			this.log.add(['c', '~Zarel', this.formatMessage(message)]);
		}
	}
	choose(reply: GreetingResponse['replies'][number]) {
		this.response = TeambuilderGreeting.responses[reply.next];
		this.forceUpdate(() => {
			if (reply.message) this.log.add(['c', PS.user.named ? PS.user.name : ' You', this.formatMessage(reply.message)]);
			this.addResponse();
		});
	}

	override render() {
		const replies = this.response.replies;
		const challenge = this.response.challenge;
		return <details class="mini-window" open style="margin-left: 0; max-width: 500px; width: auto;">
			<summary class="mini-window-header">[DM] ~Zarel</summary>
			<div class="mini-window-contents mini-window-flex ps-room-light">
				<div
					class="chat-log" role="log" aria-label="Chat with Zarel"
					style="border-bottom-left-radius: 5px; border-bottom-right-radius: 5px; background: none; max-height: 80vh"
				>
					<div class="inner message-log" role="log" style="padding: 6px 8px"></div>
					{challenge && <div class="challenge">
						<p>Zarel wants to battle!</p>
						<p><label class="label">Game:<br />
							<FormatDropdown format={challenge === 'chess' ? 'Chess' : 'Rock Paper Scissors'} />
						</label></p>
						<p>
							<a class="button" href={challenge === 'chess' ? '/battle-zarel-chess' : '/battle-zarel'}>
								<strong>Accept</strong>
							</a> {}
							<button
								class="button" disabled={challenge === 'chess'}
								onClick={challenge === 'chess' ? undefined : () => this.choose({
									message: '/me rejected the challenge', next: 'better',
								})}
							>Reject</button>
						</p>
					</div>}
					{!!replies.length && <div style="padding: 6px 8px">
						{replies.map(reply => <div>
							<button class="button" onClick={() => this.choose(reply)} style="text-align: left">
								{reply.message && this.formatMessage(reply.message)}
							</button>
						</div>)}
					</div>}
				</div>
			</div>
		</details>;
	}
}

PS.addRoomType(TeambuilderPanel);
