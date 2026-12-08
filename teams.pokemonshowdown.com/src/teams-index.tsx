/** @jsx preact.h */
/** @jsxFrag preact.Fragment */
import preact from '../../play.pokemonshowdown.com/js/lib/preact';
import { Net, MiniTeam, type ServerTeam } from './utils';
import { TeamSearcher } from './teams-search';
import { Config } from '../../play.pokemonshowdown.com/src/client-main';

declare const toID: (val: any) => string;

export interface TeamListProps {
	loc: string;
}

export class TeamIndex extends preact.Component<TeamListProps> {
	override state = {
		teams: [] as ServerTeam[],
		loggedIn: false as string | false,
		search: null as string | null,
	};
	constructor(props: TeamListProps) {
		super(props);
		void Net('/api/getteams').get({ query: { full: 1 } }).then(resultText => {
			if (resultText.startsWith(']')) resultText = resultText.slice(1);
			let result;
			try {
				result = JSON.parse(resultText);
			} catch {
				result = { actionerror: "Malformed response received. Try again later." };
			}
			this.setState(result);
		});
	}
	onInput(e: Event) {
		this.setState({ search: (e.currentTarget as HTMLInputElement).value });
	}
	searchMatch(team: ServerTeam) {
		const s = toID(this.state.search);
		if (!s) return true;
		if (!toID(this.state.search)) return true;
		if (toID(team.name).includes(s)) return true;
		if (toID(team.format).includes(s)) return true;
		if (team.team.split(',').map(toID).some(x => x.includes(s))) return true;
		if (`${team.teamid}`.startsWith(s)) return true;
		return false;
	}
	override render() {
		const teamsByFormat: Record<string, ServerTeam[]> = {};
		let i = 0;
		for (const team of this.state.teams) {
			// this way if a category is empty it doesn't just fill space, since it doesn't
			// get added unless it exists
			if (!this.searchMatch(team)) continue;
			if (!teamsByFormat[team.format]) teamsByFormat[team.format] = [];
			teamsByFormat[team.format].push(team);
			i++;
		}
		const uploadURL = `//${Config.routes.client}/view-teams-upload`;
		return <TeamSearcher {...this.props}>
			{this.state.loggedIn && <section class="section">
				<a class="button teams-upload" href={uploadURL}>
					<i class="fa fa-plus" aria-hidden="true"></i> Upload
				</a>
				<h1>{this.state.loggedIn}'s teams <small>({i})</small></h1>
				<p><label>
					Filter: {}
					<input type="search" class="textbox" value={this.state.search || ""} onInput={e => this.onInput(e)} />
				</label></p>
				{!i && <p><em>{this.state.teams.length ? 'No matching teams.' : 'You have no teams.'}</em></p>}
				{Object.entries(teamsByFormat).map(([format, teams]) => (
					<div key={format}>
						<h3>{format}</h3>
						<ul class="teamlist">
							{teams.map(team => <li key={team.teamid}><MiniTeam team={team} /></li>)}
						</ul>
					</div>
				))}
			</section>}
		</TeamSearcher>;
	}
}
