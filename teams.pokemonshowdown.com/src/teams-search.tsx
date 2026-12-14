/** @jsx preact.h */
/** @jsxFrag preact.Fragment */
import preact from '../../play.pokemonshowdown.com/js/lib/preact';
import { Dex } from '../../play.pokemonshowdown.com/src/battle-dex.ts';
import { Net, toID } from '../../play.pokemonshowdown.com/src/utils.ts';
import { type ServerTeam, MiniTeam, query } from './utils.tsx';
import { PSRouter } from './teams.tsx';
import type { TeamListProps } from './teams-index.tsx';

type SearchQuery = { uploader?: string, format?: string };

function resolveFormat(format: string) {
	const id = toID(window.BattleAliases?.[format]) || format;
	return id.startsWith('gen') ? id : Dex.modid + id;
}

export class TeamSearcher extends preact.Component<TeamListProps & { children?: preact.ComponentChildren }> {
	override state = {
		result: null as ServerTeam[] | null,
		actionerror: '',
		count: 20,
		search: null as SearchQuery | null,
		loading: false,
	};
	requestId = 0;
	loadingMore = false;
	override componentDidMount() {
		this.loadSearch();
	}
	override componentDidUpdate(prev: TeamListProps) {
		if (prev.loc !== this.props.loc) this.loadSearch();
	}
	override componentWillUnmount() {
		this.requestId++;
	}

	setSearch(search?: SearchQuery, count = 20) {
		const url = new URL(search ? '/search' : '/', location.href);
		if (search) {
			url.search = Net.encodeQuery({
				uploader: toID(search.uploader) || undefined,
				format: toID(search.format) || undefined,
				count: count === 20 ? undefined : count,
			});
		}
		if (url.pathname + url.search === this.props.loc) {
			this.loadSearch();
		} else {
			this.loadingMore = count > 20;
			PSRouter.go(url, this.loadingMore ? 'replace' : 'push');
		}
	}
	submit = (ev: Event) => {
		ev.preventDefault();
		this.setSearch(Net.formData(ev.currentTarget as HTMLFormElement) as SearchQuery);
	};
	clearSearch = () => {
		this.setSearch();
		this.base!.querySelector<HTMLInputElement>('input[name="uploader"]')!.focus();
	};
	more = () => {
		if (this.state.search) this.setSearch(this.state.search, Math.min(this.state.count + 20, 200));
	};
	loadSearch() {
		const id = ++this.requestId;
		const url = new URL(this.props.loc, location.href);
		const { count: countParam, ...filters } = Net.decodeQuery(url.search);
		const search = url.pathname === '/' ? null : filters as SearchQuery;
		if (search?.format && /^[0-9]+$/.test(search.format)) search.format = `gen${search.format}`;
		const fields = this.base!.querySelector('form')!.elements as any;
		fields.uploader.value = search?.uploader || '';
		fields.format.value = search?.format || '';
		const requestedCount = Number(countParam);
		const count = requestedCount > 0 ? requestedCount : 20;
		const result = this.loadingMore ? this.state.result : null;
		this.setState({ search, loading: !!search, actionerror: '', result });
		this.loadingMore = false;
		if (!search) return;

		const formatID = toID(search.format);
		const gen = /^(?:gen)? ?([0-9]+)$/i.exec(formatID)?.[1];
		const format = formatID && !gen ? resolveFormat(formatID) : undefined;
		void query('searchteams', {
			query: { owner: toID(search.uploader) || undefined, format, gen, count },
		}).then(response => {
			if (id !== this.requestId) return;
			if (response.actionerror) throw new Error(response.actionerror);
			this.setState({ count, result: response.result || [], loading: false });
		}).catch(e => {
			if (id !== this.requestId) return;
			this.setState({ actionerror: e.message, loading: false });
		});
	}

	override render() {
		const { search, result, loading, actionerror, count } = this.state;
		return <>
			<section class="section">
				<h1>Search teams</h1>
				<form action="/search" onSubmit={this.submit}>
					<div class="teams-index-search">
						<label class="label">
							Uploader:<br />
							<input class="textbox" type="search" name="uploader" size={14} placeholder="(default: any)" />
						</label>
						<label class="label">
							Format or generation:<br />
							<input class="textbox" type="search" name="format" size={14} placeholder="(default: any)" />
						</label>
					</div>
					<p>
						<button class="button" type="submit">
							<i class="fa fa-search" aria-hidden="true"></i> <strong>Search</strong>
						</button> {}
						<a href="/search">Recently uploaded</a>
					</p>
				</form>
			</section>
			{search ? <section class="section">
				<button
					class="button" type="button" aria-label="Clear search" title="Clear search"
					onClick={this.clearSearch} style="float:right"
				>
					<i class="fa fa-times" aria-hidden="true"></i>
				</button>
				<h1>
					{search.format ? `${search.format} teams` : search.uploader ? "Teams" : "Recently uploaded"}
					{search.uploader ? ` from ${search.uploader}` : null}
				</h1>
				{actionerror && <p class="message-error">{actionerror}</p>}
				{!loading && !actionerror && result?.length === 0 && <p>No matching teams.</p>}
				{!!result?.length && <ul class="teamlist">
					{result.map(team => <li key={team.teamid}><MiniTeam team={team} fullTeam /></li>)}
				</ul>}
				{loading && <p>Loading...</p>}
				{!loading && result?.length === count && count < 200 &&
					<p><button class="button" onClick={this.more}>More</button></p>}
			</section> : this.props.children}
		</>;
	}
}
