/** @jsx preact.h */
/** @jsxFrag preact.Fragment */
import preact from '../../play.pokemonshowdown.com/js/lib/preact';
import { getShowdownUsername, query } from './utils.tsx';
import { BattleLog } from '../../play.pokemonshowdown.com/src/battle-log.ts';
import { PSRouter } from './teams.tsx';
import { Dex, toID, type ID } from '../../play.pokemonshowdown.com/src/battle-dex.ts';
import { Teams } from '../../play.pokemonshowdown.com/src/battle-teams.ts';
import { TeamEditor } from '../../play.pokemonshowdown.com/src/battle-team-editor.tsx';

/** Defined inline in index.html. */
declare const TeamTheme: { getMode(): string, setMode(mode: string | null): void };

interface Team {
	team: string;
	title: string;
	views: number;
	ownerid: string;
	format: ID;
	private: string | null;
}

type TeamEdits = { format?: string, private?: 0 | 1 };

interface TeamViewerProps {
	loc: string;
}

export class TeamViewer extends preact.Component<TeamViewerProps> {
	id: string;
	pw?: string;
	override state = {
		team: undefined as null | void | Team,
		error: undefined as string | undefined,
		manageOpen: false,
		teamEdits: {} as TeamEdits,
		editError: null as null | string,
		copied: null as null | string,
		copyError: null as null | string,
	};
	constructor(props: TeamViewerProps) {
		super(props);
		[this.id, this.pw] = props.loc.split('-');

		void Dex.loadTextData();
		this.checkTeamID();
	}
	renderTeamInfo(team: Team) {
		const { ownerid, format, views } = team;
		const changes = this.getTeamChanges(team);
		const loggedin = toID(getShowdownUsername());
		return <>
			<p>
				By <strong style={{ color: BattleLog.usernameColor(ownerid as any) }}>{ownerid}</strong> · {}
				{format && <>[{format}] · </>}
				{team.private ? <><i class="fa fa-lock" aria-hidden="true"></i> private · </> : null}
				{views} {views === 1 ? 'view' : 'views'} {}
				<div style="float:right;margin-top:-5px">{loggedin === ownerid ? (
					<button class="button" aria-expanded={this.state.manageOpen} onClick={() => this.changeManage()}>
						<i class="fa fa-wrench" aria-hidden="true"></i> Manage
					</button>
				) : loggedin && (
					<button class="button" onClick={() => this.copyToBuilder()}>
						Copy to builder
					</button>
				)}</div>
			</p>
			{this.state.copied && <p>Copied to your teambuilder! <a href={`/view/${this.state.copied}`}>View</a></p>}
			{this.state.copyError && <p class="message-error">Error copying team: {this.state.copyError}</p>}
			{this.state.manageOpen && <fieldset class="fieldset" style="margin-bottom:1em">
				<h2>Manage team</h2>
				<p><label>
					Team visibility: {}
					<select
						class="select" name="private"
						value={this.state.teamEdits.private ?? (team.private ? 1 : 0)}
						onChange={this.editTeam}
					>
						<option value={1}>private</option>
						<option value={0}>public</option>
					</select>
				</label></p>
				<p><label>
					Team format: {}
					<input
						class="textbox" name="format" value={this.state.teamEdits.format ?? format}
						onInput={this.editTeam}
					/>
				</label></p>
				{this.state.editError && <p class="message-error">{this.state.editError}</p>}
				<p>
					<button class="button" onClick={() => this.runDelete()}>
						<i class="fa fa-trash" aria-hidden="true"></i> Delete team
					</button>
				</p>
				<p>
					<button
						class={changes ? 'button notifying' : 'button'} disabled={!changes}
						onClick={() => changes && this.commitEdit(changes)}
					><strong>Save changes</strong></button> {}
					<button class="button" onClick={() => this.setState({ manageOpen: false, teamEdits: {}, editError: null })}>
						Cancel
					</button>
				</p>
			</fieldset>}
		</>;
	}
	override render() {
		const back = !PSRouter.showingLeft() && <a href={PSRouter.leftLoc || '/'} class="button teams-back" data-close-viewer>
			<i class="fa fa-caret-left" aria-hidden="true"></i> Teams
		</a>;
		if (this.state.error) {
			return <section class="section message-error">{back}{this.state.error}</section>;
		}
		const team = this.state.team;
		if (team === null) {
			return <section class="section">
				{back}
				<h2 class="message-error">Team not found.</h2>
				<p>Either it doesn't exist or it's password protected. Check the link?</p>
			</section>;
		}
		const canShowTwoColumns = PSRouter.width >= PSRouter.twoColumnWidth;
		const twoColumns = canShowTwoColumns && PSRouter.twoColumns;

		return <section class={twoColumns ? 'section teams-two-columns' : 'section teams-one-column'}>
			{back}
			<h1>{team ? team.title || `Untitled ${this.id}` : 'Loading...'}</h1>
			{team ? this.renderTeamInfo(team) : <p>Loading...</p>}
			<div class="teams-view-options">
				{canShowTwoColumns && <label class="label">
					Team layout:<br />
					<select
						name="teamcolumns" class="select" value={PSRouter.twoColumns ? '2' : '1'}
						onChange={e => PSRouter.setColumns((e.currentTarget as HTMLSelectElement).value === '2')}
					>
						<option value="1">One column</option>
						<option value="2">Two columns</option>
					</select>
				</label>}
				<label class="label">
					Dark mode:<br />
					<select
						name="darkmode" class="select" value={TeamTheme.getMode()}
						onChange={e => TeamTheme.setMode((e.currentTarget as HTMLSelectElement).value)}
					>
						<option value="">Automatic</option>
						<option value="dark">Dark</option>
						<option value="light">Light</option>
					</select>
				</label>
			</div>
			{team && <TeamEditor
				key={team.format + '|' + team.team} exportOnly twoColumns={twoColumns}
				team={{
					name: team.title, format: team.format, packedTeam: team.team,
					key: this.id, urlKey: '', folder: '', iconCache: null, isBox: false,
				}}
			/>}
		</section>;
	}

	checkTeamID() {
		if (!/^\d+$/.test(this.id)) {
			this.setState({ error: "Invalid team ID: " + JSON.stringify(this.props.loc) });
			return;
		}
		this.loadTeamData();
	}

	changeManage() {
		this.setState({ manageOpen: !this.state.manageOpen });
	}

	showTeam(team: Team | null) {
		if (
			!team || window.BattleTeambuilderTable ||
			// Format names are not reliable to determine mods, especially inheritance trees
			(Dex.formats.get(team.format).mod === Dex.modid &&
				Teams.unpack(team.team).every(set => Dex.species.get(set.species).exists))
		) {
			this.setState({ team });
			return;
		}
		// Past generations and other mods need the teambuilder's overrides for their stats and sprites.
		this.setState({ team: undefined });
		const script = document.createElement('script');
		script.src = `${Dex.resourcePrefix}data/teambuilder-tables.js`;
		script.onload = () => this.setState({ team });
		script.onerror = () => this.setState({ error: 'Could not load data for this team format.' });
		document.head.appendChild(script);
	}

	loadTeamData() {
		const elem = document.getElementById(`teamdata-${this.props.loc}`);
		if (elem) {
			const team: Team = JSON.parse(elem.textContent);
			elem.remove();
			this.showTeam(team);
			return;
		}
		void query('getteam', { query: { teamid: this.id, password: this.pw, full: 1 } }).then(result => {
			if (result.actionerror) {
				this.setState({ error: result.actionerror });
			} else {
				this.showTeam(result.team === null ? null : result);
			}
		}).catch(e => {
			this.setState({ error: `HTTP${e.statusCode}: ${e.message}` });
		});
	}

	runDelete() {
		const conf = toID(prompt("Do you really want to delete this team? Type 'delete' to confirm."));
		if (conf !== 'delete') {
			return;
		}
		void query('deleteteam', { method: 'POST', body: { teamid: this.id } }).then(result => {
			if (result.actionerror) {
				alert(`Error deleting team: ${result.actionerror}`);
			} else {
				alert(
					result.success ?
						`Team successfully deleted.` :
						`Error while deleting team. Please try again later.`
				);
				if (result.success && PSRouter.rightLoc === this.props.loc) {
					PSRouter.go(new URL(PSRouter.leftLoc || '/', location.href), 'replace', { keepViewer: false });
				}
			}
		});
	}

	copyToBuilder() {
		void query('copyteam', { method: 'POST', body: { teamid: this.id, password: this.pw } }).then(result => {
			if (result.actionerror) {
				this.setState({ copyError: result.actionerror, copied: null });
			} else {
				this.setState({ copied: result.teamid, copyError: null });
			}
		});
	}

	editTeam = (ev: Event) => {
		const { name, value } = ev.currentTarget as HTMLInputElement | HTMLSelectElement;
		const edits: TeamEdits = {};
		if (name === 'private') edits.private = value === '1' ? 1 : 0;
		if (name === 'format') edits.format = value;
		this.setState((state: this['state']) => ({ teamEdits: { ...state.teamEdits, ...edits } }));
	};

	getTeamChanges(team: Team) {
		const edits = this.state.teamEdits;
		const changes: TeamEdits = {};
		let format: string = toID(edits.format);
		if (format && format !== team.format) {
			format = toID(window.BattleAliases?.[format]) || format;
			if (!/^gen\d+/.test(format)) format = Dex.modid + format;
			if (format !== team.format) changes.format = format;
		}
		if (edits.private !== undefined && edits.private !== (team.private ? 1 : 0)) {
			changes.private = edits.private;
		}
		return changes.format || changes.private !== undefined ? changes : null;
	}

	commitEdit(changes: TeamEdits) {
		void query('editteam', {
			method: 'POST',
			body: { teamid: this.id, ...changes },
		}).then(result => {
			if (result.actionerror) {
				this.setState({ editError: result.actionerror, teamEdits: {} });
				return;
			}
			if (result.team.private !== this.state.team?.private) {
				const path = `/view/${this.id}${result.team.private ? `-${result.team.private}` : ''}`;
				if (PSRouter.rightLoc === this.props.loc) PSRouter.go(new URL(path, location.href), 'replace');
			}
			this.setState({ teamEdits: {}, editError: null });
			this.showTeam(result.team);
		}).catch(e => this.setState({ editError: e.message }));
	}
}
