/** @jsx preact.h */
/** @jsxFrag preact.Fragment */
import preact from "../../play.pokemonshowdown.com/js/lib/preact";
import { Teams } from "../../play.pokemonshowdown.com/src/battle-teams.ts";
import { Dex, toID } from "../../play.pokemonshowdown.com/src/battle-dex.ts";
import { Net, type NetRequestOptions } from "../../play.pokemonshowdown.com/src/utils.ts";

export class PSIcon extends preact.Component<{
	pokemon?: string, item?: string, type?: string, category?: string, hideAlt?: boolean,
}> {
	override render() {
		if (this.props.pokemon) {
			return <span
				class="picon"
				style={{ background: Dex.getPokemonIcon(this.props.pokemon).replace('background:', '') }}
			></span>;
		} else if (this.props.item) {
			return <span
				className="itemicon"
				style={{ background: Dex.getItemIcon(this.props.item).replace('background:', '') }}
			></span>;
		} else if (this.props.type) {
			let type = Dex.types.get(this.props.type).name;
			if (!type) type = '???';
			let sanitizedType = type.replace(/\?/g, '%3f');
			return <img
				src={`${Dex.resourcePrefix}sprites/types/${sanitizedType}.png`}
				alt={this.props.hideAlt ? '' : type}
				height="14"
				width="32"
				class="pixelated"
				style="vertical-align:middle"
			/>;
		} else if (this.props.category) {
			const categoryID = toID(this.props.category);
			let sanitizedCategory = '';
			switch (categoryID) {
			case 'physical':
			case 'special':
			case 'status':
				sanitizedCategory = categoryID.charAt(0).toUpperCase() + categoryID.slice(1);
				break;
			default:
				sanitizedCategory = 'undefined';
				break;
			}
			return <img
				src={`${Dex.resourcePrefix}sprites/categories/${sanitizedCategory}.png`}
				alt={this.props.hideAlt ? undefined : sanitizedCategory}
				height="14"
				width="32"
				class="pixelated"
			/>;
		} else {
			return <span></span>;
		}
	}
}

export type ServerTeam = {
	teamid: string,
	format: string,
	private: string | null,
	team: string,
	name?: string,
	title?: string,
};

export class MiniTeam extends preact.Component<{ team: ServerTeam, fullTeam?: boolean }> {
	override render() {
		const team = this.props.team;
		return <a
			class="team"
			style={{ color: 'black', textDecoration: 'none' }}
			href={`/view/${team.teamid}${team.private ? `-${team.private}` : ''}`}
		>
			<strong>
				{team.name || team.title || "Untitled " + team.teamid} {}
				{team.private ? <i class="fa fa-lock"></i> : null}
			</strong>
			<small>
				{(this.props.fullTeam ?
					Teams.unpackSpeciesOnly(team.team) :
					team.team.split(',')
				).map(x => <PSIcon pokemon={x} />) || <em>(Empty team)</em>}
			</small>
		</a>;
	}
}

export function getShowdownUsername() {
	const vals = document.cookie.split(';');
	for (let cookie of vals) {
		const [part, ...rest] = cookie.split('=');
		const data = decodeURIComponent(rest.join('='));
		if (toID(part) === 'showdownusername' || toID(part) === 'sid') {
			return data.split(',')[0];
		}
	}
	return null;
}

export function query(act: string, opts?: NetRequestOptions) {
	return Net('/api/' + act).get(opts).then(resultText => {
		if (resultText.startsWith(']')) resultText = resultText.slice(1);
		let result;
		try {
			result = JSON.parse(resultText);
		} catch {
			result = { actionerror: "Malformed response received. Try again later." };
		}
		return result;
	});
}
