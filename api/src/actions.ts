/**
 * This file handles all loginserver actions. Each of these can be requested by making a request to
 * /api/actionname, or to action.php?act=actname
 * By Mia
 * @author mia-pi-git
 */
import { promises as fs, readFileSync, watchFile } from 'node:fs';
import * as pathModule from 'node:path';
import * as module from 'node:module';
import { Config } from './config-loader.ts';
import { Ladder, type LadderEntry } from './ladder.ts';
import { OAuth } from './oauth.ts';
import { Replays } from '../../lib/replays.ts';
import {
	type ActionContext, type ActionRequest, type QueryHandler, Server, DISPATCH_PREFIX,
} from './server.ts';
import { ActionError, User } from '../../lib/users.ts';
import {
	toID, updateserver, bash, time, signAsync, verify, TimeSorter,
} from './utils.ts';
import * as tables from './tables.ts';
import { SQL } from './database.ts';
import IPTools from './ip-tools.ts';

const require = module.createRequire(import.meta.url);
const CONFIG_DIR = pathModule.resolve(
	import.meta.dirname, process.env.NODE_TEST_CONTEXT ? 'test/fixtures' : '../../config'
);
const COLORS_PATH = pathModule.join(CONFIG_DIR, 'colors.json');
const COIL_PATH = pathModule.join(CONFIG_DIR, 'coil.json');
const CUSTOM_CSS_DIR = pathModule.join(CONFIG_DIR, 'customcss');
const TEAMS_PATH = pathModule.resolve(import.meta.dirname, '../../caches/pokemon-showdown/dist/sim/teams.js');

export interface Suspect {
	formatid: string;
	start_date: number;
	coil: number | null;
	gxe: number | null;
	elo: number | null;
}

function loadData(path: string) {
	try {
		const data = readFileSync(path, 'utf-8');
		return JSON.parse(data);
	} catch {
		return {};
	}
}

export let coil: Record<string, number> = loadData(COIL_PATH);
let updating = false;

if (!process.env.NODE_TEST_CONTEXT) {
	watchFile(COIL_PATH, () => {
		coil = loadData(COIL_PATH);
	});
}

const redundantFetch = async (targetUrl: string, data: RequestInit, attempts = 0): Promise<Response | null> => {
	if (attempts >= 10) return null;
	let out;
	try {
		out = await fetch(targetUrl, data);
	} catch (e: any) {
		console.log('error in smogon fetch', e);
		if (e.code === 400) return null;
		return redundantFetch(targetUrl, data, attempts + 1);
	}
	return out;
};

function signForSmogon(data: string) {
	const key = Config.privateKeys[Config.smogonKeyId];
	if (!key) throw new ActionError("Smogon signing key unavailable.", 500);
	return signAsync(data, key);
}

export const smogonFetch = async (
	targetUrl: string, method: string, data: { [k: string]: any },
	options = { retry: true }
) => {
	const bodyText = JSON.stringify(data);
	const hash = await signForSmogon(bodyText);
	return (options.retry ? redundantFetch : fetch)(`https://www.smogon.com/${targetUrl}`, {
		method,
		body: new URLSearchParams({ data: bodyText, hash }),
	});
};

export function checkSuspectVerified(
	rating: LadderEntry,
	suspect: Suspect
) {
	let reqsMet = 0;
	let reqCount = 0;
	const userData: Partial<{ elo: number, gxe: number, coil: number }> = {};
	const reqKeys = ['elo', 'coil', 'gxe'] as const;
	for (const k of reqKeys) {
		const val = suspect[k];
		if (!val) continue;
		reqCount++;
		switch (k) {
		case 'coil':
			const N = rating.w + rating.l + rating.t;
			const coilNum = Math.round(40.0 * rating.gxe * (2.0 ** (-coil[suspect.formatid] / N)));
			if (coilNum >= suspect.coil!) {
				reqsMet++;
			}
			userData.coil = coilNum;
			break;
		case 'elo': case 'gxe':
			if (rating[k] >= val) {
				reqsMet++;
			}
			userData[k] = rating[k];
			break;
		}
	}
	if (
		// sanity check for reqs existing just to be totally safe
		(reqsMet > 0 && reqsMet === reqCount) &&
		// did not play games before the test began
		(rating?.first_played && rating.first_played > suspect.start_date)
	) {
		void smogonFetch("tools/api/suspect-verify", "POST", {
			userid: rating.userid,
			format: suspect.formatid,
			reqs: {
				required: { elo: suspect.elo, gxe: suspect.gxe, coil: suspect.coil },
				actual: userData,
			},
			suspectStartDate: suspect.start_date,
		});
		return true;
	}
	return false;
}

function exportTeam(team: string) {
	const { Teams } = require(TEAMS_PATH);
	const teamData = Teams.unpack(team);
	if (!teamData) return team;
	return Teams.export(teamData);
}

function requireTeamMutationRequest(context: ActionContext, params: ActionRequest) {
	if (context.request.method !== 'POST' ||
		(!params.sid && !context.isSameOriginRequest())) {
		throw new ActionError("Invalid team change request.");
	}
}

const legacyLogin: QueryHandler = async function (params) {
	if (params.password !== undefined || params.idToken !== undefined) {
		throw new ActionError('pass is the legacy API and password/idToken is the new API');
	}
	const { name } = params;
	if (!name || !params.pass) {
		throw new ActionError('incorrect login data, you need "name" and "pass" fields');
	}
	User.validateName(name);
	const userid = toID(name);
	if (!userid) {
		throw new ActionError('incorrect login data, userid must contain at least one letter or number');
	}

	const challenge = await this.session.getChallenge(params, { requireChallenge: true });
	const user = await this.session.login(name, { pass: params.pass });
	const assertion = await this.session.getLegacyAssertion({ userid, user, challenge });
	return {
		actionsuccess: true,
		assertion,
		curuser: { loggedin: true, username: name, userid },
	};
};

export const actions: { [k: string]: QueryHandler } = {
	async register(params) {
		this.verifyCrossDomainRequest();
		const { username, password, cpassword, captcha } = params;
		User.validateName(username);
		const userid = toID(username);
		if (!/[a-z]/.test(userid)) {
			throw new ActionError(`Your username must include at least one letter.`);
		}
		if (await tables.users.get(userid)) {
			throw new ActionError("Your username is already taken.");
		}

		if (!password) {
			throw new ActionError('You must specify a password.');
		}
		if (userid.startsWith('guest')) {
			throw new ActionError(`Your username cannot start with 'guest'.`);
		}
		if (password.replace(/\s/ig, '').length < 5) {
			throw new ActionError(`Your password must have at least 5 characters.`);
		}
		if (password !== cpassword) {
			throw new ActionError(`Your passwords do not match.`);
		}
		if (toID(captcha) !== 'pikachu') {
			throw new ActionError(`Answer the anti-spam question.`);
		}
		const regcount = await this.session.getRecentRegistrationCount(2 * 60 * 60);
		if (regcount && regcount > 2) {
			throw new ActionError(`You cannot register more than 2 names every 2 hours.`);
		}
		const challenge = await this.session.getChallenge(params, { requireChallenge: true });
		const user = await this.session.addUser(username, password);
		if (user === null) {
			throw new ActionError(`Your username is already taken.`);
		}
		const assertion = await this.session.getLegacyAssertion({ userid, user, challenge });
		return {
			assertion,
			actionsuccess: !!assertion && !assertion.startsWith(';'),
			curuser: { loggedin: true, username, userid },
		};
	},

	async logout(params) {
		if (this.request.method !== "POST" || !params.userid) {
			return { actionsuccess: false };
		}
		const user = await this.getUser();
		if (params.userid !== user?.id) {
			return { actionsuccess: false };
		}
		await this.session.logout(true);
		return { actionsuccess: true };
	},

	async login(params) {
		if (this.request.method !== 'POST') {
			throw new ActionError('For security reasons, logins must happen with POST data.');
		}
		if (params.pass !== undefined) return legacyLogin.call(this, params);

		if (!this.isSameOriginRequest()) {
			this.response.statusCode = 403;
			throw new ActionError('Login requires a same-origin request.');
		}
		const { name, password, idToken } = params;
		User.validateName(name);
		const userid = toID(name);
		if (!userid) throw new ActionError('Your username must contain at least one letter or number.');

		if (password !== undefined && idToken !== undefined) {
			throw new ActionError('Please supply only one login credential.');
		}
		if (password === '') throw new ActionError('Please enter a password.');
		if (idToken === '') throw new ActionError('Missing ID token.');
		const challenge = await this.session.getChallenge(params);
		const passwordOrToken = password ? { password } : idToken ? { idToken } : undefined;
		if (passwordOrToken) await this.session.login(name, passwordOrToken);

		const user = await this.getUser();
		const loggedin = user?.id === userid;
		const curuser = { loggedin, username: loggedin ? user.name : name, userid };
		const result = await this.session.getAssertion({ userid, user, challenge });
		if ('actionerror' in result) return loggedin ? { ...result, curuser } : result;
		return {
			...result,
			curuser,
			actionsuccess: passwordOrToken && true,
		};
	},

	// Google redirects the login popup here with a POST.
	async 'login/google'(params) {
		this.setHeader('Cache-Control', 'no-store');
		const idToken = params.credential;
		delete params.credential;
		const csrf = this.session.cookies.get('g_csrf_token');
		if (this.request.method !== 'POST' || !csrf || params.g_csrf_token !== csrf || !idToken) {
			this.response.statusCode = 403;
			return 'Invalid Google sign-in request.';
		}
		const state = new URLSearchParams(params.state);
		const name = state.get('name') || '';
		const next = new URLSearchParams({ name });
		for (const key of ['origin', 'popup']) {
			if (state.has(key)) next.set(key, state.get(key)!);
		}
		try {
			User.validateName(name);
			if (await User.getLoginMethod(name) !== 'google') {
				throw new ActionError('This account doesn\'t use Google to log in.');
			}
			await this.session.login(name, { idToken });
			next.set('submitted', '');
		} catch (error: any) {
			if (error?.name !== 'ActionError') throw error;
			next.set('failed', 'google');
		}
		this.response.statusCode = 303;
		this.setHeader('Location', '/login?' + next.toString());
		return '';
	},

	async updateuserstats(params) {
		const server = await this.requireServer();

		const date = parseInt(params.date!);
		const usercount = parseInt(params.users! || params.usercount!);
		if (isNaN(date) || isNaN(usercount)) {
			return { actionsuccess: false };
		}

		await tables.userstats.replace({
			serverid: server.id, date, usercount,
		});

		if (server.id === Config.mainServer) {
			await tables.userstatshistory.insert({ date, usercount });
		}
		return { actionsuccess: true };
	},

	async upkeep(params) {
		const prefix = this.verifyCrossDomainRequest();
		const challenge = await this.session.getChallenge(params, { prefix });
		const user = await this.getUser();
		if (user && !params.sid && this.session.cookies.get('sid')?.split(',')[0] !== user.name) {
			await this.session.updateCookie();
		}
		const name = user?.name || this.session.cookies.get('showdown_username') || '';
		const userid = toID(name);
		const username = userid.startsWith('guest') ? '' : name;
		const assertion = username && userid ? await this.session.getLegacyAssertion({ userid, user, challenge }) : '';
		return { assertion, username, loggedin: !!user };
	},

	json() {
		throw new ActionError("Malformed request", 400);
	},

	async addreplay(params) {
		// required params:
		//   id, format, log, players
		// optional params:
		//   inputlog, hidden, password

		const server = await this.getServer(true);
		if (!server) {
			// legacy error
			return { errorip: this.getIp() };
		}

		// the server must send all the required values
		if (!params.id || !params.format || !params.log || !params.players) {
			throw new ActionError("Required params: id, format, log, players", 400);
		}
		// player usernames cannot be longer than 18 characters
		if (params.players.split(',').some(p => p.length > 18)) {
			throw new ActionError("Player names must be 18 chars or shorter", 400);
		}
		// the battle ID must be valid
		// the format from the battle ID must match the format ID
		const extractedFormatId = /^([a-z0-9]+)-[0-9]+$/.exec(`${params.id}`)?.[1];
		const formatId = toID(params.format);
		if (!extractedFormatId || formatId !== extractedFormatId) {
			throw new ActionError("Format ID must match the one in the replay ID", 400);
		}

		if (server.id !== Config.mainServer) {
			params.id = server.id + '-' + params.id;
		}

		const id = ('' + params.id).toLowerCase().replace(/[^a-z0-9-]+/g, '');
		let isPrivate: 0 | 1 | 2 = params.hidden ? 1 : 0;
		if (params.hidden === '2') isPrivate = 2;
		const players = params.players.split(',').map(p => User.wordfilter(p));
		const out = await Replays.add({
			id,
			log: params.log,
			players,
			format: params.format,
			uploadtime: time(),
			rating: null,
			inputlog: params.inputlog || null,
			private: isPrivate,
			password: params.password || null,
		});

		this.setPrefix(''); // No need for prefix since only usable by server.
		return { replayid: out };
	},

	prepreplay() {
		throw new ActionError("No longer exists; use addreplay.", 410);
	},

	uploadreplay() {
		throw new ActionError("No longer exists; use addreplay.", 410);
	},

	async invalidatecss() {
		const server = await this.requireServer();

		// No need to sanitise server['id'] because it should be safe already.
		const cssfile = pathModule.join(CUSTOM_CSS_DIR, `${server['id']}.css`);
		try {
			await fs.unlink(cssfile);
			return { actionsuccess: true };
		} catch {
			return { actionsuccess: false };
		}
	},

	async changepassword(params) {
		if (this.request.method !== 'POST') {
			throw new ActionError(`'changepassword' requests can only be made with POST data.`);
		}
		if (!params.oldpassword) {
			throw new ActionError(`Specify your current password.`);
		}
		if (!params.password) {
			throw new ActionError(`Specify your new password.`);
		}
		if (!params.cpassword) {
			throw new ActionError(`Repeat your new password.`);
		}

		const user = await this.getUser();
		if (!user) {
			throw new ActionError('Your session has expired. Please log in again.');
		}
		if (params.password !== params.cpassword) {
			throw new ActionError('Your new passwords do not match.');
		}
		const account = await tables.users.get(user.id);
		if (!account || !(await this.session.verifyPassword(account, { pass: params.oldpassword }))) {
			throw new ActionError('Your old password was incorrect.');
		}
		params.password = params.password.replace(/\s/ig, '');
		if (params.password.length < 5) {
			throw new ActionError('Your new password must be at least 5 characters long.');
		}
		const actionsuccess = await this.session.changePassword(user.id, params.password);
		return { actionsuccess };
	},

	async changeusername(params) {
		if (this.request.method !== 'POST') {
			throw new ActionError('Invalid request (username changing must be done through POST requests).');
		}
		const { username } = params;
		User.validateName(username);
		const actionsuccess = await this.session.changeUsername(username);
		return { actionsuccess };
	},

	async getassertion(params) {
		const prefix = this.verifyCrossDomainRequest();
		const error = params.userid && User.nameError(params.userid);
		if (error) return ';;' + error;
		const user = await this.getUser();
		params.userid = toID(params.userid) || user?.id || '';
		const challenge = await this.session.getChallenge(params, { prefix });
		return this.session.getLegacyAssertion({ userid: params.userid, user, challenge });
	},

	async ladderupdate(params) {
		const server = await this.getServer(true);
		if (server?.id !== Config.mainServer) {
			// legacy error
			return { errorip: this.getIp() };
		}

		const formatid = toID(params.format);
		params.p1 = toID(params.p1);
		params.p2 = toID(params.p2);
		if (!formatid) throw new ActionError("Invalid format.");
		if (!params.score) throw new ActionError("Score required.");
		const ladder = new Ladder(formatid);
		if (!Ladder.isValidPlayer(params.p1)) return 0;
		if (!Ladder.isValidPlayer(params.p2)) return 0;

		const out: { [k: string]: any } = {};
		const [p1rating, p2rating] = await ladder.addMatch(params.p1, params.p2, parseFloat(params.score));

		const suspect = await tables.suspects.get(formatid);
		if (suspect) {
			for (const rating of [p1rating, p2rating]) {
				checkSuspectVerified(rating, suspect);
			}
		}
		out.actionsuccess = true;
		out.p1rating = p1rating;
		out.p2rating = p2rating;
		delete out.p1rating.rpdata;
		delete out.p2rating.rpdata;
		this.setPrefix('');	// No need for prefix since only usable by server.
		return out;
	},

	async ladderget(params) {
		// used by the client; doesn't need a serverid check; Main can be assumed

		const user = Ladder.isValidPlayer(params.user);
		if (!user) throw new ActionError("Invalid username.");

		const ratings = await Ladder.getAllRatings(user) as (LadderEntry & { suspect?: boolean, coil?: number })[];
		for (const rating of ratings) {
			const coilB = coil[rating.formatid];
			if (coilB !== undefined) {
				const N = rating.w + rating.l + rating.t;
				rating.coil = N ? 40 * rating.gxe * 2 ** (-coilB / N) : 0;
			}
			const suspect = await tables.suspects.get(rating.formatid);
			if (suspect) {
				rating.suspect = !!rating.first_played && rating.first_played > suspect.start_date;
			}
		}
		return ratings;
	},

	async mmr(params) {
		const server = await this.getServer(true);
		if (server?.id !== Config.mainServer) {
			// legacy error
			return { errorip: "This ladder is not for your server. You should turn off Config.remoteladder." };
		}
		if (!toID(params.format)) throw new ActionError("Specify a format.");
		const ladder = new Ladder(params.format!);
		if (!Ladder.isValidPlayer(params.user)) return 1000;

		const rating = await ladder.getRating(params.user!);
		return rating?.elo || 1000;
	},

	async restart(params) {
		const result = await actions.rebuildclient.call(this, params);
		const [code, stdout, stderr] = await bash('npm run api:reload');
		if (code) throw new ActionError(`API reload failed:\n${stderr || stdout}`);
		return result;
	},

	async rebuildclient(params) {
		await this.requireMainServer();

		if (!Config.mainServerIP) {
			throw new ActionError(`This feature is disabled.`);
		}
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError(`Access denied for ${this.getIp()}.`);
		}
		if (updating) {
			throw new ActionError(`An update is already in progress.`);
		}
		updating = true;
		try {
			if (!await updateserver()) throw new ActionError(`Git update failed.`);
			for (const [command, error] of [
				['npm install --include=dev --no-audit --no-fund', 'Dependency installation failed'],
				[`node build${params.full ? ' full' : ''}`, 'Compilation failed'],
				['npm run typecheck', 'Type checking failed'],
			]) {
				const [code, stdout, stderr] = await bash(command);
				if (code) throw new ActionError(`${error}:\n${stderr || stdout}`);
			}
			return { updated: true, success: true };
		} finally {
			// eslint-disable-next-line require-atomic-updates -- Only the request holding the guard can release it.
			updating = false;
		}
	},

	async updatenamecolor(params) {
		await this.requireMainServer();

		const userid = toID(params.userid);
		if (!userid) {
			throw new ActionError('No userid was specified.');
		}
		const source = toID(params.source);
		if ('source' in params && !source) {
			throw new ActionError('No color adjustment was specified.');
		}
		if (userid.length > 18 || source.length > 18) {
			throw new ActionError('Usernames can only be 18 characters long');
		}
		const by = toID(params.by);
		if (!by) {
			throw new ActionError('Specify the action\'s actor.');
		}
		const colors = {} as Record<string, string>;
		try {
			const content = await fs.readFile(COLORS_PATH, 'utf-8');
			Object.assign(colors, JSON.parse(content));
		} catch (err) {
			if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
				throw new ActionError(`Could not read color file (${err as any})`);
			}
		}
		let entry: string;
		if (!('source' in params)) {
			if (!colors[userid]) {
				throw new ActionError(
					'That user does not have a custom color set by the loginserver. ' +
					'Ask an admin to remove it manually if they have one.'
				);
			} else {
				delete colors[userid];
				entry = 'Username color was removed';
			}
		} else {
			colors[userid] = source;
			entry = `Username color was set to "${source}"${params.reason ? ` (${params.reason})` : ``}`;
		}
		await fs.mkdir(CONFIG_DIR, { recursive: true });
		await fs.writeFile(COLORS_PATH, JSON.stringify(colors));

		await tables.usermodlog.insert({
			userid, actorid: by, date: time(), ip: this.getIp(), entry,
		});

		return { success: true };
	},

	async updatecoil(params) {
		await this.requireMainServer();

		const formatid = toID(params.format);
		if (!formatid) {
			throw new ActionError('No format was specified.');
		}
		const source = parseFloat(`${params.coil_b!}`);
		if ('coil_b' in params && (isNaN(source) || !source || source < 1)) {
			throw new ActionError('No B value was specified.');
		}
		if (!('coil_b' in params)) {
			if (!coil[formatid]) {
				throw new ActionError('That format does not have COIL set.');
			} else {
				delete coil[formatid];
			}
		} else {
			coil[formatid] = source;
		}
		await fs.mkdir(CONFIG_DIR, { recursive: true });
		await fs.writeFile(COIL_PATH, JSON.stringify(coil));

		return { success: true };
	},

	async setstanding(params) {
		await this.requireMainServer();

		const userid = toID(params.user);
		if (!userid) {
			throw new ActionError("Target username not specified.");
		}
		const actor = toID(params.actor);
		if (!actor) {
			throw new ActionError("The staff executing this action must be specified.");
		}
		if (!params.reason?.length) {
			throw new ActionError("A reason must be specified.");
		}
		const standing = Number(params.standing);
		if (isNaN(standing) || !params.standing) {
			throw new ActionError("No standing specified.");
		}
		if (!Config.standings[standing]) {
			throw new ActionError("Invalid standing.");
		}
		const res = await tables.users.update(userid, {
			banstate: standing,
		});
		if (!res.affectedRows) {
			throw new ActionError("User not found.");
		}
		await tables.usermodlog.insert({
			actorid: actor,
			userid,
			date: time(),
			ip: this.getIp(),
			entry: `Standing changed to ${standing} (${Config.standings[standing]}): ${params.reason}`,
		});
		return { success: true };
	},

	async ipstanding(params) {
		await this.requireMainServer();

		const ip = params.ip?.trim() || "";
		if (!IPTools.ipRegex.test(ip)) {
			throw new ActionError("Invalid IP provided.");
		}
		const actor = toID(params.actor);
		if (!actor) {
			throw new ActionError("The staff executing this action must be specified.");
		}
		if (!params.reason?.length) {
			throw new ActionError("A reason must be specified.");
		}
		const standing = Number(params.standing);
		if (isNaN(standing) || !params.standing) {
			throw new ActionError("No standing specified.");
		}
		if (!Config.standings[standing]) {
			throw new ActionError("Invalid standing.");
		}
		const matches = await tables.users.selectAll(['userid'])`WHERE ip = ${ip}`;
		for (const { userid } of matches) {
			await tables.users.update(userid, { banstate: standing });
			await tables.usermodlog.insert({
				actorid: actor,
				userid,
				date: time(),
				ip: this.getIp(),
				entry: `Standing changed to ${standing} (${Config.standings[standing]}): ${params.reason}`,
			});
		}
		return { success: matches.length };
	},

	async ipmatches(params) {
		await this.requireMainServer();

		const userid = toID(params.id);
		if (!userid) {
			throw new ActionError("User not specified.");
		}
		const res = await tables.users.get(userid);
		if (!res) {
			throw new ActionError(`User ${userid} not found.`);
		}
		return {
			matches: await tables.users.selectAll(['userid', 'banstate'])`WHERE ip = ${res.ip}`,
		};
	},
	// oauth is broken into a few parts
	// oauth/page - public-facing part
	// oauth/api/page - api part (does the actual action)
	async 'oauth/authorize'(params) {
		const { clientId, redirectUri, challenge } = await OAuth.getAuthorizationRequest(params);
		const query = new URLSearchParams({ client_id: clientId, redirect_uri: redirectUri, challenge });
		if (params.token) query.set('token', params.token);
		this.response.statusCode = 303;
		this.setHeader('Cache-Control', 'private, no-store');
		this.setHeader('Referrer-Policy', 'no-referrer');
		this.setHeader('Location', 'https://pokemonshowdown.com/login?' + query.toString());
		return '';
	},

	// make a token if they don't already have it
	async 'oauth/api/authorize'(params) {
		if (this.request.method !== 'POST') {
			throw new ActionError("OAuth authorization requires POST.");
		}
		if (!this.isSameOriginRequest()) {
			throw new ActionError("OAuth authorization requires a same-origin request.");
		}
		const user = await this.getUser();
		if (!user) {
			throw new ActionError("You're not logged in.");
		}
		if (params.userid && params.userid !== user.id) {
			throw new ActionError("Your login changed. Reload this page to continue.");
		}
		const client = await OAuth.getClient(params.client_id, params.redirect_uri, 'redirect_uri');
		return OAuth.authorize(client, user.id);
	},

	async 'oauth/api/refreshtoken'(params) {
		const origin = this.request.headers.origin;
		const client = await OAuth.getClient(params.client_id, origin);
		if (origin) this.allowCORS(origin);
		const token = (params.token || "").toString();
		if (!token) {
			throw new ActionError('No token provided.');
		}
		return OAuth.refreshToken(client, token);
	},

	// validate assertion & get token if it's valid
	async 'oauth/api/getassertion'(params) {
		const origin = this.request.headers.origin;
		const client = await OAuth.getClient(params.client_id, origin);
		if (origin) this.allowCORS(origin);
		const token = (params.token || "").toString();
		if (!token) {
			throw new ActionError('No token provided.');
		}
		const owner = await OAuth.getTokenOwner(client, token);
		if (!owner) return { success: false };
		const challenge = await this.session.getChallenge(params, { requireChallenge: 'packed' });
		const account = await tables.users.get(toID(owner), ['group']);
		const user = new User(owner, account?.group);
		return this.session.getLegacyAssertion({ userid: user.id, user, challenge });
	},

	'oauth/authorized'() {
		this.response.setHeader('Content-Type', 'text/html');
		const content = OAuth.authorizedPage;
		this.response.setHeader('Content-Length', Buffer.byteLength(content));
		return content;
	},

	async 'oauth/api/authorized'() {
		const user = await this.getUser();
		if (!user) {
			throw new ActionError("You're not logged in.");
		}
		return {
			username: user.id,
			applications: await OAuth.getAuthorizedApplications(user.id),
		};
	},

	async 'oauth/api/revoke'(params) {
		const user = await this.getUser();
		if (!user) {
			throw new ActionError("You're not logged in.");
		}
		return OAuth.revoke(user.id, params.uri);
	},

	async getteams(params) {
		this.verifyCrossDomainRequest();
		const user = await this.getUser();
		if (!user) {
			return { loggedIn: false, teams: [] }; // don't wanna nag people with popups if they aren't logged in
		}
		let teams;
		try {
			teams = await tables.teams.selectAll(
				SQL`teamid, team, format, title as name, private`
			)`WHERE ownerid = ${user.id}`;
		} catch (e) {
			Server.crashlog(e, 'a teams database query', params);
			throw new ActionError('The server could not load your teams. Please try again later.');
		}
		for (const t of teams) {
			const mons = [];
			const sets = t.team.split(']');
			for (const s of sets) {
				const parts = s.split('|');
				// defer to species if exists, otherwise name
				mons.push(parts[1] || parts[0]);
			}
			// feed it only the species names, that way we can render it in teambuilder
			// and fetch the team later
			t.team = mons.join(',');
		}
		return { loggedIn: user.name, teams };
	},
	async getteam(params) {
		const user = await this.getUser();
		let { teamid, password, full, raw } = params;
		teamid = toID(teamid);
		password = toID(password);
		if (!teamid) {
			throw new ActionError("Invalid team ID");
		}
		try {
			const data = await tables.teams.selectOne(
				full ? SQL`team, private, ownerid, format, title, views` : SQL`ownerid, team, private`
			)`WHERE teamid = ${teamid}`;
			const owns = !!user && data?.ownerid === user.id;
			if (!data || (owns ? false : (data.private && (password !== toID(data.private))))) {
				return { team: null };
			}
			if ('views' in data && !owns) {
				// we only increment views if it's a full load - since the teams client
				// only uses getteam with full (which counts). otherwise it's just the
				// builder loading it, which doesn't count
				// or it's a rando api call, in which case i also do not care
				// IMMEDIATE AFTER UPDATE: figure out why calling
				// .update(teamid, {views: data.views + 1}) crashes
				await tables.teams.query()`UPDATE teams SET views = views + 1 WHERE teamid = ${teamid}`;
				data.views += 1;
			}
			if (raw) data.team = exportTeam(data.team) || data.team;
			return data;
		} catch (e) {
			Server.crashlog(e, 'a teams database request', params);
			throw new ActionError("Failed to fetch team. Please try again later.");
		}
	},
	async editteam(params) {
		requireTeamMutationRequest(this, params);
		const user = await this.getUser();
		if (!user) {
			throw new ActionError("Must be logged in to edit teams.");
		}
		const teamid = Number(params.teamid);
		if (!teamid || teamid < 0 || isNaN(teamid)) {
			throw new ActionError(`Invalid team ID: ${params.teamid || "none"}`);
		}
		const team = await tables.teams.get(teamid);
		if (!team) {
			throw new ActionError("Team not found.");
		}
		if (team.ownerid !== user.id) {
			throw new ActionError(`You cannot edit that team, as it is not yours.`);
		}
		const edit: Record<string, string | number | null> = {};
		if ('private' in params) {
			const priv = Number(params.private);
			if (![1, 0].includes(priv)) {
				throw new ActionError(`Invalid privacy setting: ${params.private || "none"}`);
			}
			if (Boolean(priv) !== !!team.private) {
				if (priv === 1) {
					edit.private = Replays.generatePassword(20);
				} else {
					edit.private = null;
				}
			}
		}
		if ('format' in params) {
			const f = toID(params.format);
			if (f.length && toID(team.format) !== f) {
				edit.format = f;
			}
		}
		if (!Object.keys(edit).length) {
			return { success: false, team };
		} else {
			await tables.teams.update(team.teamid, edit);
		}
		return { success: true, team: await tables.teams.get(team.teamid) };
	},
	async deleteteam(params) {
		requireTeamMutationRequest(this, params);
		const user = await this.getUser();
		if (!user) {
			throw new ActionError("Must be logged in to edit teams.");
		}
		const teamid = Number(params.teamid);
		if (!teamid || teamid < 0 || isNaN(teamid)) {
			throw new ActionError(`Invalid team ID: ${params.teamid || "none"}`);
		}
		const team = await tables.teams.get(teamid);
		if (!team) {
			throw new ActionError("Team not found.");
		}
		if (team.ownerid !== user.id) {
			throw new ActionError(`You cannot delete that team, as it is not yours.`);
		}
		await tables.teams.deleteAll()`WHERE teamid = ${teamid}`;
		return { success: true };
	},
	async copyteam(params) {
		requireTeamMutationRequest(this, params);
		let { teamid, password } = params;
		const user = await this.getUser();
		if (!user) {
			throw new ActionError("Must be logged in to copy teams.");
		}
		teamid = toID(teamid);
		password = toID(password);
		if (!teamid) {
			throw new ActionError("Invalid team ID");
		}
		const data = await tables.teams.selectOne(
			SQL`team, private, ownerid, format, title`
		)`WHERE teamid = ${teamid}`;
		const owns = data?.ownerid === user.id;
		if (!data || (owns ? false : (data.private && (password !== toID(data.private))))) {
			throw new ActionError("Access denied");
		}
		const newPw = Replays.generatePassword(20);
		const result = await tables.teams.query()`INSERT INTO teams (${{
			team: data.team,
			private: newPw,
			format: data.format,
			title: `Copy of '${data.title}' by ${data.ownerid}`,
			views: 0,
			ownerid: user.id,
			date: new Date().toISOString(),
		}}) RETURNING *;`;
		return { teamid: `${result[0].teamid}-${newPw}` };
	},
	async searchteams(params) {
		let count = Number(params.count) || 20;
		const user = await this.getUser();
		if (!user) {
			count = 20; // limit results just to be safe
		}
		const args = SQL``;
		if (count > 200) {
			throw new ActionError("Cannot search more than 200 teams at a time.");
		}
		let appended = false;
		if (toID(params.format)) {
			args.append(SQL` format = ${toID(params.format)}`);
			appended = true;
		}
		const uploader = toID(params.uploader ?? params.owner);
		if (uploader) {
			if (appended) args.append(SQL` AND `);
			args.append(SQL`ownerid = ${uploader}`);
			appended = true;
		}
		if (params.gen) {
			const gen = Number(params.gen);
			if (!Number.isInteger(gen) || gen < 1 || gen > 9) throw new ActionError(`Invalid generation: ${params.gen}`);
			if (appended) args.append(SQL` AND `);
			args.append(SQL`format LIKE ${`gen${gen}%`}`);
			appended = true;
		}

		if (appended) args.append(SQL` AND `);
		args.append(SQL` private IS NULL`);

		return {
			result: await tables.teams.query(
				SQL`SELECT * FROM teams WHERE ${args} ORDER BY date DESC LIMIT ${count}`
			),
			count,
		};
	},
	'replays/recent'() {
		this.allowCORS();
		return Replays.recent();
	},
	async 'replays/check-login'() {
		this.setHeader('Cache-Control', 'private, no-store');
		const user = await this.getUser();
		if (!user) return DISPATCH_PREFIX + ',';
		return (
			DISPATCH_PREFIX + `${user.name},` +
			`${user.isSysop() ? 'sysop' : user.isLeader() ? 'leader' : ''}`
		);
	},
	async 'replays/search'(params) {
		this.allowCORS();
		if (params.sort && params.sort !== 'rating' && params.sort !== 'date') {
			throw new ActionError('Sort must be "rating" or "date"');
		}
		const usernames = [
			...(params.username || params.user || '').split(','),
			...(params.username2 || params.user2 || '').split(','),
		].map(toID).filter(Boolean);
		if (usernames.length > 2) {
			throw new ActionError(`Limit 2 usernames in a search`);
		}
		const page = Number(params.page || '1');
		const before = Number(params.before) || undefined;
		if (isNaN(page) || page !== Math.trunc(page) || page <= 0) {
			throw new ActionError(`Invalid page number: ${params.page!}`);
		}
		if (params.page && before) {
			throw new ActionError(`Cannot set both "page" and "before", please choose one method of pagination`);
		}

		if (params.contains) {
			if (Object.keys(params).length > 1) {
				throw new ActionError(`Contains can't be combined with other things.`);
			}
			return Replays.fullSearch(params.contains);
		}

		const search = {
			usernames,
			format: toID(params.format),
			page,
			before,
			byRating: params.sort === 'rating',
		};
		return Replays.search(search);
	},
	async 'replays/search.json'(params) {
		this.allowCORS();
		if (params.sort && params.sort !== 'rating' && params.sort !== 'date') {
			throw new ActionError('Sort must be "rating" or "date"');
		}
		const usernames = [
			...(params.username || params.user || '').split(','),
			...(params.username2 || params.user2 || '').split(','),
		].map(toID).filter(Boolean);
		if (usernames.length > 2) {
			throw new ActionError(`Limit 2 usernames in a search`);
		}
		const page = Number(params.page || '1');
		const before = Number(params.before) || undefined;
		if (isNaN(page) || page !== Math.trunc(page) || page <= 0) {
			throw new ActionError(`Invalid page number: ${params.page!}`);
		}
		if (params.page && before) {
			throw new ActionError(`Cannot set both "page" and "before", please choose one method of pagination`);
		}

		if (params.contains) {
			if (Object.keys(params).length > 2) {
				throw new ActionError(`Contains can't be combined with other things.`);
			}
			this.response.setHeader('Content-Type', 'application/json');
			try {
				return JSON.stringify(await Replays.fullSearch(params.contains));
			} catch {
				throw new ActionError(`Could not search (timeout?)`);
			}
		}

		const search = {
			usernames,
			format: toID(params.format),
			page,
			before,
			byRating: params.sort === 'rating',
		};
		const results = await Replays.search(search);
		this.response.setHeader('Content-Type', 'application/json');
		return JSON.stringify(results);
	},
	async 'replays/searchprivate'(params) {
		this.verifyCrossDomainRequest();

		const user = await this.getUser();
		if (!user) throw new ActionError(`Access denied: You must be logged in.`);
		if (params.sort && params.sort !== 'rating' && params.sort !== 'date') {
			throw new ActionError('Sort must be "rating" or "date"');
		}
		const usernames = [
			...(params.username || params.user || '').split(','),
			...(params.username2 || params.user2 || '').split(','),
		].map(toID).filter(Boolean);
		if (usernames.length > 2) {
			throw new ActionError(`Limit 2 usernames in a search`);
		}
		const page = Number(params.page || '1');
		const before = Number(params.before) || null;
		if (isNaN(page) || page !== Math.trunc(page) || page <= 0) {
			throw new ActionError(`Invalid page number: ${params.page!}`);
		}
		if (params.page && before) {
			throw new ActionError(`Cannot set both "page" and "before", please choose one method of pagination`);
		}
		if (!(user.isSysop() || usernames.includes(user.id))) {
			throw new ActionError(`Access denied: You must be logged in as a username you're searching for.`);
		}

		const search = {
			usernames,
			format: toID(params.format),
			page,
			byRating: params.sort === 'rating',
			isPrivate: true,
		};
		return Replays.search(search);
	},
	async 'replays/edit'(params) {
		const user = await this.getUser();
		if (!user?.isLeader()) throw new ActionError(`Access denied.`);
		const id = (params.id || '').toLowerCase();
		if (id && !/^[a-z0-9-]+$/.test(id)) throw new ActionError(`Invalid replay ID.`);
		if (!id) throw new ActionError(`No replay ID was provided.`);
		const replay = await Replays.get(id);
		if (!replay) throw new ActionError(`Replay ${id} not found.`);
		switch (Number(params.private)) {
		case 3:
		case 2:
		case 1:
		case 0:
			replay.private = Number(params.private) as 0;
			break;
		default:
			throw new ActionError(`Invalid private value: ${params.private!}`);
		}
		const editedReplay = await Replays.edit(replay);
		return { password: editedReplay.password || undefined };
	},
	async 'replays/batch'(params) {
		if (!params.ids) {
			throw new ActionError("Invalid batch replay request, must provide ids");
		}
		const ids = params.ids.split(',');
		if (ids.length > 51) throw new ActionError(`Limit 51 IDs (you have ${ids.length}).`);
		return Replays.getBatch(ids);
	},
	async 'replays/get.json'(params) {
		if (params.manage === undefined) this.allowCORS();
		const [id, password] = Replays.splitPasswordSuffix(params.id || '');
		const replay = id ? await Replays.get(id, params.countview !== undefined) : undefined;
		if (!replay || (replay.password && replay.password !== password)) {
			this.response.statusCode = 404;
			return '';
		}

		if (replay.inputlog) {
			if (params.manage !== undefined) {
				const user = await this.getUser();
				if (!user?.isLeader()) throw new ActionError('Access denied: not logged in as an admin');
			} else if (!Replays.isSafeInputlog(replay.formatid!)) {
				delete replay.inputlog;
			}
		}
		this.setHeader('Content-Type', 'application/json');
		return JSON.stringify(replay);
	},
	async 'replays/get.log'(params) {
		this.allowCORS();
		const [id, password] = Replays.splitPasswordSuffix(params.id || '');
		const replay = id ? await tables.replays.get(id, ['id', 'password', 'log']) : undefined;
		if (!replay || (replay.password && replay.password !== password)) {
			this.response.statusCode = 404;
			return '';
		}
		return replay.log;
	},
	async 'replays/get.inputlog'(params) {
		if (params.manage === undefined) this.allowCORS();
		const fullid = params.id || '';
		const [id, password] = Replays.splitPasswordSuffix(fullid);
		const replay = id ? await tables.replays.get(id, ['id', 'password', 'formatid', 'inputlog']) : undefined;
		if (!replay || (replay.password && replay.password !== password)) {
			this.response.statusCode = 404;
			return '';
		}
		if (replay.inputlog) {
			if (params.manage !== undefined) {
				const user = await this.getUser();
				if (!user?.isLeader()) throw new ActionError('Access denied: not logged in as an admin');
			} else if (!Replays.isSafeInputlog(replay.formatid)) {
				this.response.statusCode = 403;
				return (
					`[access denied: not a random battle]\n\n` +
					`If you are an admin, you can get this using: ` +
					`https://replay.pokemonshowdown.com/${fullid}.inputlog?manage`
				);
			}
		}
		if (!replay.inputlog) {
			this.response.statusCode = 410;
			return '[inputlog not found]';
		}
		return replay.inputlog;
	},
	// sent by ps server
	async 'smogon/validate'(params) {
		await this.requireMainServer();
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError("Access denied.");
		}
		params.username = toID(params.username);
		if (!params.username) {
			throw new ActionError("Invalid PS username provided.");
		}
		return {
			signed_username: await signForSmogon(params.username),
		};
	},
	async 'smogon/createpost'(params) {
		await this.requireMainServer();
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError("Access denied.");
		}
		if (!Config.smogonBotID) {
			throw new ActionError("Smogon posting is not configured.");
		}
		const threadID = Number(params.thread);
		if (!Number.isInteger(threadID) || threadID <= 0) {
			throw new ActionError("Invalid thread ID.");
		}
		if (!params.message?.trim()) {
			throw new ActionError("No message specified.");
		}

		let status, raw;
		try {
			const res = await smogonFetch("forums/bridge", "POST", {
				fn: 'create-post',
				author: Config.smogonBotID,
				thread_id: threadID,
				message: params.message,
			}, { retry: false });
			status = res!.status;
			raw = await res!.text();
		} catch (e: any) {
			throw new ActionError(`Request to Smogon failed (check the thread before retrying): ${e.message}`);
		}

		let out;
		try {
			out = JSON.parse(raw);
		} catch {}
		const error = out?.error || out?.errors?.[0];
		if (error) throw new ActionError(`Smogon error: ${error.message || error}`);
		const postID = Number(out?.post?.post_id || out?.post_id);
		if (status !== 200 || !postID) {
			throw new ActionError(
				`Unexpected response from Smogon (check the thread before retrying): ${status} ${raw.slice(0, 200)}`
			);
		}
		return { postID };
	},
	async 'smogon/assoc-ips'(params) {
		const signature = params.hash;
		if (!params.data || !signature) {
			throw new ActionError("Access denied");
		}
		const key = Config.smogonPublicKey;
		if (!key) throw new ActionError("Smogon key not set.");

		const verified = verify(params.data, key, signature);
		if (!verified) throw new ActionError("Data not verified, access denied");
		// smogon prefers not having to use this, and since we've verified
		// it IS from smogon, we can skip this
		this.useDispatchPrefix = false;

		const userid = toID(params.data);
		if (!userid) throw new ActionError("Invalid userid provided.");
		const userData = await tables.users.get(userid);
		const times = new TimeSorter();
		if (userData) {
			times.add(userData.ip, userData.registertime);
			// probably more recent, if they overlap
			if (userData.loginip) {
				times.add(userData.loginip, userData.logintime);
			}
		}
		const sessions = await tables.sessions.selectAll()`WHERE userid = ${userid}`;
		for (const s of sessions) {
			times.add(s.ip, s.time);
		}
		if (Config.getUserIPs) {
			times.merge(await Config.getUserIPs(userid));
		}

		return { ips: times.toJSON() };
	},

	async 'suspects/add'(params) {
		await this.requireMainServer();
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError("Access denied.");
		}
		const id = toID(params.format);
		if (!id) throw new ActionError("No format ID specified.");
		if (!params.reqs) {
			throw new ActionError("Reqs not specified.");
		}
		let reqs;
		try {
			reqs = JSON.parse(params.reqs);
		} catch {
			throw new ActionError("Invalid reqs sent.");
		}
		if (!(reqs.gxe || reqs.elo || reqs.coil) || Object.values(reqs).some(x => typeof x !== 'number')) {
			throw new ActionError("Invalid reqs sent.");
		}
		const start = time();
		let out;
		try {
			const res = await smogonFetch("tools/api/suspect-create", "POST", {
				date: `${start}`,
				reqs,
				format: id,
			});
			if (!res) throw new Error('failed');
			out = await res.json();
		} catch (e: any) {
			throw new ActionError("Failed to update Smogon suspect test record: " + e.message);
		}
		const existing = await tables.suspects.get(id);
		if (existing) {
			await tables.suspects.update(id, {
				elo: reqs.elo || null,
				gxe: reqs.gxe || null,
				coil: reqs.coil || null,
			});
		} else {
			await tables.suspects.insert({
				formatid: id,
				start_date: start,
				elo: reqs.elo || null,
				gxe: reqs.gxe || null,
				coil: reqs.coil || null,
			});
		}
		return { success: true, url: out.url };
	},
	async 'suspects/edit'(params) {
		await this.requireMainServer();
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError("Access denied.");
		}
		const id = toID(params.format);
		if (!id) throw new ActionError("No format ID specified.");
		const suspect = await tables.suspects.get(id);
		if (!suspect) throw new ActionError("There is no ongoing suspect for " + id);
		let reqs;
		try {
			reqs = JSON.parse(params.reqs || "");
			for (const k in reqs) {
				if (!['coil', 'elo', 'gxe'].includes(k)) {
					throw new Error("Invalid req type: " + k);
				}
				if (reqs[k]) {
					reqs[k] = Number(reqs[k]);
					if (isNaN(reqs[k])) {
						throw new Error("Req values must be numbers.");
					}
				} else {
					reqs[k] = null;
				}
			}
		} catch (e: any) {
			throw new ActionError("Invalid reqs sent: " + e.message);
		}
		await tables.suspects.update(id, reqs);
		await smogonFetch("tools/api/suspect-edit", "POST", {
			date: suspect.start_date,
			format: id,
			reqs,
		});
		return { success: true };
	},
	async 'suspects/end'(params) {
		await this.requireMainServer();
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError("Access denied.");
		}
		const id = toID(params.format);
		if (!id) throw new ActionError("No format ID specified.");
		const suspect = await tables.suspects.get(id);
		if (!suspect) throw new ActionError("There is no ongoing suspect for " + id);
		await tables.suspects.delete(id);
		await smogonFetch("tools/api/suspect-end", "POST", {
			formatid: id,
			time: suspect.start_date,
		});
		return { success: true };
	},
	async 'suspects/verify'(params) {
		await this.requireMainServer();
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError("Access denied.");
		}
		const id = toID(params.format || params.formatid);
		if (!id) throw new ActionError("No format ID specified.");
		const suspect = await tables.suspects.get(id);
		if (!suspect) throw new ActionError("There is no ongoing suspect for " + id);
		const userid = toID(params.userid);
		if (!userid || userid.length > 18) throw new ActionError("Invalid userid Pprovided.");
		const rating = await new Ladder(id).getRating(userid);
		if (!rating) throw new ActionError("That user has no ratings in the given ladder.");
		return {
			result: checkSuspectVerified(rating, suspect),
		};
	},
	async setbot(params) {
		await this.requireMainServer();
		if (this.getIp() !== Config.mainServerIP) {
			throw new ActionError("Access denied.");
		}
		const owner = toID(params.owner);
		const bot = toID(params.bot);
		const remove = !!toID(params.remove);
		if (!bot) {
			throw new ActionError(`Missing 'bot' account name parameters.`);
		}
		if (owner === bot) {
			throw new ActionError(`Owner and bot must differ.`);
		}
		const botData = await tables.users.get(bot);
		if (!botData) {
			throw new ActionError(`Bot account '${bot}' does not exist.`);
		}
		// allow changing if owner is set on this req and they don't have an owner
		if (!remove && botData.group === 10 && !(owner && !botData.account)) {
			throw new ActionError(`User '${bot}' is already marked as a bot.`);
		} else if (remove && botData.group !== 10) {
			throw new ActionError(`User ${bot} is not marked as a bot.`);
		} else if (remove && botData.account) {
			throw new ActionError(
				`User '${bot}' is confirmed through the bot registry. ` +
				`Please ask an admin to undo this.`
			);
		}
		if (owner) {
			const ownerData = await tables.users.get(owner);
			if (!ownerData) {
				throw new ActionError(`Owner account '${owner}' does not exist.`);
			}
			if (ownerData.account) {
				throw new ActionError(`Bot accounts cannot be marked as owners of other bot accounts.`);
			}
		}
		if (botData.group > 1 && botData.group < 10) {
			throw new ActionError(`Cannot mark a staff account as a bot.`);
		}
		await tables.users.update(bot, {
			account: owner || null,
			group: remove ? 1 : 10,
		});
		return { success: true };
	},
};

if (Config.actions) {
	Object.assign(actions, Config.actions);
}
