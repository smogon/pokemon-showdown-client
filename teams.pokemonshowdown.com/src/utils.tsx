/**********************************************************************
 * Net
 *********************************************************************/
/** @jsx preact.h */
/** @jsxFrag preact.Fragment */
import preact from "../../play.pokemonshowdown.com/js/lib/preact";
import { Teams } from "../../play.pokemonshowdown.com/src/battle-teams";
import { Dex } from "../../play.pokemonshowdown.com/src/battle-dex";

declare const toID: (str: any) => string;

export interface PostData {
	[key: string]: string | number | undefined;
}
export interface NetRequestOptions {
	method?: 'GET' | 'POST';
	body?: string | PostData;
	query?: PostData;
}
export class HttpError extends Error {
	statusCode?: number;
	body: string;
	constructor(message: string, statusCode: number | undefined, body: string) {
		super(message);
		this.name = 'HttpError';
		this.statusCode = statusCode;
		this.body = body;
		try {
			(Error as any).captureStackTrace(this, HttpError);
		} catch {}
	}
}
export class NetRequest {
	uri: string;
	constructor(uri: string) {
		this.uri = uri;
	}

	/**
	 * Makes a basic http/https request to the URI.
	 * Returns the response data.
	 *
	 * Will throw if the response code isn't 200 OK.
	 *
	 * @param opts request opts
	 */
	get(opts: NetRequestOptions = {}): Promise<string> {
		return new Promise((resolve, reject) => {
			const xhr = new XMLHttpRequest();
			let uri = this.uri;
			if (opts.query) {
				uri += (uri.includes('?') ? '&' : '?') + Net.encodeQuery(opts.query);
			}
			xhr.open(opts.method || 'GET', uri);
			xhr.onreadystatechange = function () {
				const DONE = 4;
				if (xhr.readyState === DONE) {
					if (xhr.status === 200) {
						resolve(xhr.responseText || '');
						return;
					}
					const err = new HttpError(xhr.statusText || "Connection error", xhr.status, xhr.responseText);
					reject(err);
				}
			};
			if (opts.body) {
				xhr.setRequestHeader("Content-Type", "application/x-www-form-urlencoded");
				xhr.send(Net.encodeQuery(opts.body));
			} else {
				xhr.send();
			}
		});
	}

	/**
	 * Makes a http/https POST request to the given link.
	 * @param opts request opts
	 * @param body POST body
	 */
	post(opts: Omit<NetRequestOptions, 'body'>, body: PostData | string): Promise<string>;
	/**
	 * Makes a http/https POST request to the given link.
	 * @param opts request opts
	 */
	post(opts?: NetRequestOptions): Promise<string>;
	post(opts: NetRequestOptions = {}, body?: PostData | string) {
		if (!body) body = opts.body;
		return this.get({
			...opts,
			method: 'POST',
			body,
		});
	}
}

export function Net(uri: string) {
	if (uri.startsWith('/') && !uri.startsWith('//') && Net.defaultRoute) uri = Net.defaultRoute + uri;
	if (uri.startsWith('//') && document.location.protocol === 'file:') uri = 'https:' + uri;
	return new NetRequest(uri);
}

/** Prepends URLs starting with `/` with this string. Used by testclient. */
Net.defaultRoute = '';

Net.encodeQuery = function (data: string | PostData) {
	if (typeof data === 'string') return data;
	let urlencodedData = '';
	for (const key in data) {
		if ((data as any)[key] === undefined) continue;
		if (urlencodedData) urlencodedData += '&';
		urlencodedData += encodeURIComponent(key) + '=' + encodeURIComponent((data as any)[key]);
	}
	return urlencodedData;
};
Net.decodeQuery = function (queryData: string): { [key: string]: string } {
	let out: { [key: string]: string } = {};
	const questionIndex = queryData.indexOf('?');
	if (questionIndex >= 0) queryData = queryData.slice(questionIndex + 1);
	queryData = queryData.replace(/\+/g, ' ');
	for (const queryPart of queryData.split('&')) {
		const [key, value] = queryPart.split('=');
		out[decodeURIComponent(key)] = decodeURIComponent(value || '');
	}
	return out;
};
Net.formData = function (form: HTMLFormElement): { [name: string]: string | boolean } {
	// not technically all `HTMLInputElement`s but who wants to cast all these?
	const elements = form.querySelectorAll<HTMLInputElement>('input[name], select[name], textarea[name]');
	const out: { [name: string]: string | boolean } = {};
	for (const element of elements) {
		if (element.type === 'checkbox') {
			out[element.name] = element.getAttribute('value') ? (
				element.checked ? element.value : ''
			) : (
				!!element.checked
			);
		} else if (element.type !== 'radio' || element.checked) {
			out[element.name] = element.value;
		}
	}
	return out;
};

/**********************************************************************
 * Models
 *********************************************************************/

export class PSSubscription {
	observable: PSModel | PSStreamModel<any>;
	listener: (value?: any) => void;
	constructor(observable: PSModel | PSStreamModel<any>, listener: (value?: any) => void) {
		this.observable = observable;
		this.listener = listener;
	}
	unsubscribe() {
		const index = this.observable.subscriptions.indexOf(this);
		if (index >= 0) this.observable.subscriptions.splice(index, 1);
	}
}

/**
 * PS Models roughly implement the Observable spec. Not the entire
 * spec - just the parts we use. PSModel just notifies subscribers of
 * updates - a simple model for React.
 */
export class PSModel {
	subscriptions = [] as PSSubscription[];
	subscribe(listener: () => void) {
		const subscription = new PSSubscription(this, listener);
		this.subscriptions.push(subscription);
		return subscription;
	}
	subscribeAndRun(listener: () => void) {
		const subscription = this.subscribe(listener);
		subscription.listener();
		return subscription;
	}
	update() {
		for (const subscription of this.subscriptions) {
			subscription.listener();
		}
	}
}

/**
 * PS Models roughly implement the Observable spec. PSStreamModel
 * streams some data out. This is very not-React, which generally
 * expects the DOM to be a pure function of state. Instead PSModels
 * which hold state, PSStreamModels give state directly to views,
 * so that the model doesn't need to hold a redundant copy of state.
 */
export class PSStreamModel<T = string> {
	subscriptions = [] as PSSubscription[];
	updates = [] as T[];
	subscribe(listener: (value: T) => void) {
		// TypeScript bug
		const subscription: PSSubscription = new PSSubscription(this, listener);
		this.subscriptions.push(subscription);
		if (this.updates.length) {
			for (const update of this.updates) {
				subscription.listener(update);
			}
			this.updates = [];
		}
		return subscription;
	}
	subscribeAndRun(listener: (value: T) => void) {
		const subscription = this.subscribe(listener);
		subscription.listener(null);
		return subscription;
	}
	update(value: T) {
		if (!this.subscriptions.length) {
			// save updates for later
			this.updates.push(value);
		}
		for (const subscription of this.subscriptions) {
			subscription.listener(value);
		}
	}
}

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
