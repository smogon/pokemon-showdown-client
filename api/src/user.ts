/**
 * Users and sessions
 *
 * Handles authentication, renaming, etc.
 *
 * @author Zarel, mia-pi-git
 */

import * as bcrypt from 'bcrypt';
import { Config } from './config-loader.ts';
import * as crypto from 'node:crypto';
import * as gal from 'google-auth-library';
import { SQL } from './database.ts';
import type { ActionContext, ActionRequest } from './server.ts';
import { toID, time, signAsync } from './utils.ts';
import {
	ladder, loginthrottle, loginattempts, sessions, users, usermodlog,
} from './tables.ts';

const SID_DURATION = 2 * 7 * 24 * 60 * 60;
const LOGINTIME_INTERVAL = 24 * 60 * 60;

/**
 * Throw this to end a request with an `actionerror` message.
 */
export class ActionError extends Error {
	httpStatus: number;
	constructor(message: string, httpStatus = 200) {
		super(message);
		this.httpStatus = httpStatus;
		this.name = 'ActionError';
		Error.captureStackTrace(this, ActionError);
	}
}

export class User {
	name = 'Guest';
	id = 'guest';
	loggedIn = '';
	group = 0;
	constructor(name?: string) {
		if (name) this.setName(name);
	}
	static nameError(name?: string | null) {
		if (!name) return 'Please enter a username.';
		return /[,|;]/.test(name) ? "Usernames can't contain a comma (,), vertical bar (|), or semicolon (;)." : '';
	}
	static validateName(name?: string): asserts name is string {
		const error = User.nameError(name);
		if (error) throw new ActionError(error);
	}
	static async getLoginMethod(name: string) {
		const account = await users.get(toID(name));
		if (!account) return null;
		if (account.banstate >= 100 || ((account as any).password && account.nonce)) return 'unavailable';
		return account.email?.endsWith('@') ? 'google' : 'password';
	}
	static async fromSid(cookie?: string, session?: Session) {
		const parts = cookie?.split(',').filter(Boolean);
		if (parts?.length !== 3) return null;
		const [name, id, secret] = parts;
		const sessionId = parseInt(id);
		if (session) session.sidhash = secret;
		if (!sessionId) return null;

		const now = time();
		const row = await sessions.get(sessionId, SQL`sid, timeout, userid`);
		if (!row || !(await bcrypt.compare(secret, row.sid))) {
			session?.deleteCookie();
			return null;
		}
		if (row.userid !== toID(name)) return null;
		if (row.timeout < now) {
			await sessions.deleteAll()`WHERE timeout = ${now}`;
			session?.deleteCookie();
			return null;
		}

		const account = await users.get(row.userid, ['username', 'group', 'banstate']);
		if (account && account.banstate >= 100) {
			session?.deleteCookie();
			return null;
		}
		const displayName = account?.username && toID(account.username) === row.userid ?
			account.username.replace(/[,|;]/g, '') : name;
		if (session) session.session = sessionId;
		return new User().setLoggedIn(displayName, account?.group || 0);
	}
	setName(name: string) {
		this.name = name;
		this.id = toID(name);
	}
	setLoggedIn(name: string, group: number) {
		this.setName(name);
		this.loggedIn = this.id;
		this.group = group;
		return this;
	}
	logout() {
		this.setName('Guest');
		this.loggedIn = '';
	}
	isSysop() {
		return Config.sysops.includes(this.id);
	}
	isLeader() {
		// 2 - admin with 2fa
		// 6 - admin (no 2fa)
		return [2, 6].includes(this.group);
	}
}

export type PasswordOrToken = { password: string } | { idToken: string };

interface AssertionChallenge {
	keyId?: number;
	challenge: string;
	token?: string;
	prefix: string;
	serverHost: string;
	error?: string;
}

export class Session {
	sidhash = '';
	context: ActionContext;
	session = 0;
	readonly cookies: ReadonlyMap<string, string>;
	constructor(context: ActionContext) {
		this.context = context;
		this.cookies = this.parseCookie(context.request.headers.cookie);
	}
	getSid() {
		if (this.sidhash) return this.sidhash;
		const cached = this.cookies.get('sid');
		if (cached) {
			const [, sessionId, sid] = cached.split(',');
			this.sidhash = sid;
			this.session = parseInt(sessionId);
			return this.sidhash;
		}
		return '';
	}
	makeSid() {
		if (Config.makeSid) return Config.makeSid.call(this);
		return crypto.randomBytes(24).toString('hex');
	}
	async setSid() {
		if (!this.sidhash) {
			this.sidhash = await this.makeSid();
		}
		await this.updateCookie();
		return this.sidhash;
	}

	parseCookie(cookieString?: string) {
		const list = new Map<string, string>();
		if (!cookieString) return list;
		const parts = cookieString.split(';');
		for (const part of parts) {
			const [curName, val] = part.split('=').map(i => i.trim());
			list.set(curName, decodeURIComponent(val));
		}
		return list;
	}
	deleteCookie() {
		if (this.sidhash) {
			this.session = 0;
			this.context.setHeader(
				"Set-Cookie",
				`sid=${encodeURIComponent(`,,${this.sidhash}`)}; ` +
				`Max-Age=0; Domain=${Config.routes.root}; Path=/; Secure; SameSite=None`
			);
		} else {
			this.context.setHeader(
				"Set-Cookie",
				`sid=;` +
				`Max-Age=0; Domain=${Config.routes.root}; Path=/; Secure; SameSite=None`
			);
		}
	}
	async updateCookie() {
		const name = (await this.context.getUser()).name;
		if (toID(name) === 'guest') return;
		if (!this.sidhash) {
			return this.deleteCookie();
		}
		const rawsid = encodeURIComponent([name, this.session, this.sidhash].join(','));
		this.context.setHeader(
			'Set-Cookie',
			`sid=${rawsid}; Max-Age=31363200; Domain=${Config.routes.root}; Path=/; Secure; SameSite=None`
		);
	}

	async getRecentRegistrationCount(period: number) {
		const ip = this.context.getIp();
		const timestamp = time() - period;
		const result = await users.selectOne<{ regcount: number }>(
			SQL`COUNT(*) AS regcount`
		)`WHERE \`ip\` = ${ip} AND \`registertime\` > ${timestamp}`;
		return result?.['regcount'] || 0;
	}
	async addUser(username: string, password: string) {
		const hash = await bcrypt.hash(password, Config.passwordCost);
		const userid = toID(username);
		const ip = this.context.getIp();

		const result = await users.insertIgnore({
			userid, username, passwordhash: hash, email: null, registertime: time(), ip,
		});

		if (!result.affectedRows) {
			// 0 affected rows almost always means user already exists
			return null;
		}
		return this.login(username, { password });
	}
	async login(name: string, passwordOrToken: PasswordOrToken | { pass: string }) {
		const curTime = time();
		const user = await this.context.getUser();
		const userid = toID(name);
		const account = await users.get(userid);
		if (!account) {
			if (!('pass' in passwordOrToken)) throw new ActionError('This username is not registered.');
			// unregistered
			await this.logout();
			return user.setLoggedIn(name, 0);
		}
		// THIS IS ACTUALLY IMPORTANT TO CHECK HERE. DO NOT DELETE. -Zarel
		if (account.banstate >= 100) throw new ActionError('Your username is no longer available.');
		const verified = await this.verifyPassword(account, passwordOrToken);
		if (!verified) {
			throw new ActionError('Wrong password.');
		}
		await this.logout();
		const timeout = (curTime + SID_DURATION);
		const ip = this.context.getIp();
		const sidhash = this.sidhash = await this.makeSid();
		const res = await sessions.insert({
			userid,
			sid: await bcrypt.hash(sidhash, Config.sidCost),
			time: time(),
			timeout,
			ip,
		});
		this.session = res.insertId || 0;
		return user.setLoggedIn(name, account.group);
	}
	async logout(deleteCookie = false) {
		if (!this.session) return false;
		const user = await this.context.getUser();
		await sessions.delete(this.session);
		this.sidhash = '';
		this.session = 0;
		if (deleteCookie) this.deleteCookie();
		user.logout();
	}
	static unpackChallenge(
		{ challengekeyid, challenge, challstr }: { challengekeyid?: string, challenge?: string, challstr?: string },
		requireChallenge: boolean | 'packed' = false
	): { rawChallenge: string, challenge: string, keyId?: number, token?: string, error?: string } {
		if (challstr !== undefined && challenge !== undefined) {
			throw new ActionError('Please supply only one of challstr and challenge.');
		}
		const rawChallenge = challstr ?? challenge ?? '';
		if (!rawChallenge && requireChallenge) throw new ActionError('No challstr provided.');

		challenge = rawChallenge;
		const delimiter = [';', '%7C', '|'].find(delim => rawChallenge.includes(delim));
		let token;
		if (delimiter) {
			[challengekeyid, challenge, token] = rawChallenge.split(delimiter);
		}
		if (requireChallenge === 'packed') {
			if (!delimiter || !challengekeyid || !/^\d+$/.test(challengekeyid)) {
				throw new ActionError('Send the full challstr from the game server, including its key ID.');
			}
			if (!challenge) throw new ActionError('The challenge string is missing its challenge.');
		}

		const keyId = delimiter || challengekeyid ? Number(challengekeyid) : undefined;
		if (!challenge && keyId !== undefined) throw new ActionError('No challstr provided.');
		if (challenge && keyId === undefined) throw new ActionError('The challenge is missing its key ID.');

		const parsed = { rawChallenge, keyId, challenge, token: token || undefined };
		// Return any errors that getLegacyAssertion needs to convert to the legacy error format
		if (challenge && toID(challenge) !== challenge) return { ...parsed, error: 'Corrupt challenge' };
		if (keyId === undefined) return parsed;
		if (!Number.isInteger(keyId) || keyId < 1) {
			return { ...parsed, error: (
				'This server is requesting an invalid login key. ' +
				'This probably means that either you are not connected to a server, ' +
				'or the server is set up incorrectly.'
			) };
		}
		if (Config.compromisedkeys.includes(keyId)) {
			return { ...parsed, error: (
				`This server is using login key ${keyId}, which is no longer supported. ` +
				`Please tell the server operator to update their config.js file.`
			) };
		}
		if (Config.challengekeyid !== keyId) return { ...parsed, error: 'Unknown key ID' };
		return parsed;
	}
	async getChallenge(
		params: ActionRequest,
		{ prefix = '', requireChallenge }: { prefix?: string, requireChallenge?: boolean | 'packed' } = {}
	): Promise<AssertionChallenge> {
		const { rawChallenge, ...parsed } = Session.unpackChallenge(params, requireChallenge);
		const serverHost = await this.context.getHostForAssertion();
		return { ...parsed, prefix, serverHost };
	}
	async getLegacyAssertion(request: { userid: string, user?: User | null, challenge: AssertionChallenge }) {
		const result = await this.getAssertion(request);
		if ('actionerror' in result) return ';;' + result.actionerror;
		if (result.status === 'password-required') return ';';
		if (result.status === 'google-required') return ';;@gmail';
		return result.assertion || '';
	}
	async getAssertion({ userid, user, challenge }: {
		userid: string, user?: User | null, challenge: AssertionChallenge,
	}): Promise<
		{ actionerror: string } |
		{ status: 'guest' | 'signed-in' | 'google-required' | 'password-required', assertion?: string }
		> {
		if (challenge.error) return { actionerror: challenge.error };
		if (userid === 'guest') {
			return { status: 'password-required' };
		} else if (userid.startsWith('guest')) {
			return { actionerror: 'Your username cannot start with \'guest\'.' };
		} else if (userid.length > 18) {
			return { actionerror: 'Your username must be less than 19 characters long.' };
		} else if (!Session.isUseridAllowed(userid)) {
			return { actionerror: 'Your username contains disallowed text.' };
		}
		let data;
		const ip = this.context.getIp();
		let forceUsertype: string | false = false;
		if (!user) user = await this.context.getUser();
		if (Config.autolockip.includes(ip)) {
			forceUsertype = '5';
		}
		let userType;
		const userData = user.loggedIn ? await users.get(user.id, SQL`banstate, registertime, logintime`) : null;
		const { banstate, group, registertime, logintime } = userData || {
			banstate: 0, registertime: 0, logintime: 0, group: 0,
		};
		const { serverHost } = challenge;

		if (user.loggedIn === userid) {
			// already logged in
			userType = '2';
			if (user.isSysop()) {
				userType = '3';
			} else {
				const customType = Config.getUserType?.call(
					this, user, banstate, serverHost
				);
				if (forceUsertype) {
					userType = forceUsertype;
				} else if (customType) {
					userType = customType;
				} else if (banstate <= -10) {
					userType = '4';
				} else if (banstate >= 100) {
					return { actionerror: 'Your username is no longer available.' };
				} else if (banstate >= 40) {
					userType = '2';
				} else if (banstate >= 30) {
					userType = '6';
				} else if (banstate >= 20) {
					userType = '5';
				} else if (group === 10) {
					userType = '10';
				} else if (banstate === 0) {
					// should we update autoconfirmed status? check to see if it's been long enough
					if (registertime && time() - registertime > (7 * 24 * 60 * 60)) {
						const ladders = await ladder.selectOne(['formatid'])`WHERE userid = ${userid} AND w != 0`;
						if (ladders) {
							userType = '4';
							void users.update(userid, { banstate: -10 });
						}
					}
				}
			}
			if (!logintime || time() - logintime > LOGINTIME_INTERVAL) {
				await users.update(userid, { logintime: time(), loginip: ip });
			}
			data = `${userid},${userType},${time()},${serverHost}`;
		} else {
			if (userid.length < 1 || !/[a-z]/.test(userid)) {
				return { actionerror: 'Your username must contain at least one letter.' };
			}
			const method = await User.getLoginMethod(userid);
			if (method === 'unavailable') return { actionerror: 'Your username is no longer available.' };
			if (method) return { status: `${method}-required` };

			// Unregistered username.
			userType = forceUsertype || '1';
			data = `${userid},${userType},${time()},${serverHost}`;
		}
		const status = user.loggedIn === userid ? 'signed-in' : 'guest';
		if (challenge.keyId === undefined) return { status };

		data = challenge.prefix + challenge.challenge + ',' + data;
		if (Config.validateassertion) {
			data = await Config.validateassertion.call(
				this, challenge.token, user, data, serverHost
			);
		}

		return { status, assertion: data + ';' + await signAsync('RSA-SHA1', data, Config.privatekey) };
	}
	static getBannedNameTerms() {
		return [
			...(Config.bannedTerms || []),
			'nigger', 'nigga', 'faggot',
			/(lol|ror)icon/, 'lazyafrican',
			'tranny',
		];
	}
	static isUseridAllowed(userid: string) {
		for (const term of Session.getBannedNameTerms()) {
			if (typeof term === 'object' ? term.test(userid) : userid.includes(term)) {
				return false;
			}
		}
		return true;
	}
	static wordfilter(user: string) {
		for (const term of Session.getBannedNameTerms()) {
			user = user.replace(term, '*');
		}
		return user;
	}
	static oauth = new gal.OAuth2Client();
	async changePassword(name: string, pass: string) {
		const userid = toID(name);
		const user = await this.context.getUser();

		const userData = await users.get(userid);
		if (!userData) return false;

		const entry = `Password changed from: ${userData.passwordhash!}`;
		await usermodlog.insert({
			userid, actorid: userid, date: time(), ip: this.context.getIp(), entry,
		});
		const passwordhash = await bcrypt.hash(pass, Config.passwordCost);
		await users.update(userid, {
			passwordhash, nonce: null,
		});
		await sessions.deleteAll()`WHERE userid = ${userid}`;
		if (user.id === userid) {
			await this.login(name, { pass });
		}
		return true;
	}
	async verifyPassword(
		account: { userid: string, email: string | null, passwordhash: string | null },
		passwordOrToken: PasswordOrToken | { pass: string }
	) {
		const ip = this.context.getIp();
		const { userid } = account;
		let attempts = (await loginattempts.get(userid)) as { time: number, count: number };
		if (attempts) {
			const shouldBeBlocked = (
				// too many attempts
				attempts.count >= 500 && !(
					// has an active login session on that IP - it's them, let them through
					await sessions.selectOne()`WHERE ip = ${ip} AND userid = ${userid}` ||
					// 2fa, allow them through
					!!account.email
				)
			);
			if (shouldBeBlocked) {
				attempts.count++;
				await loginattempts.update(userid, { time: time(), count: attempts.count });
				throw new ActionError(
					`Too many unrecognized login attempts have been made against this account. Please try again later.`
				);
			} else if (attempts.time + 24 * 60 * 60 < time()) {
				attempts = {
					time: time(),
					count: 0,
				};
			}
		}
		let throttleTable = await loginthrottle.get(
			ip, ['count', 'time']
		) as { count: number, time: number } || null;
		if (throttleTable) {
			if (throttleTable.count > 500) {
				throttleTable.count++;
				await loginthrottle.update(ip, {
					count: throttleTable.count,
					lastuserid: userid,
					time: time(),
				});
				return false;
			} else if (throttleTable.time + 24 * 60 * 60 < time()) {
				throttleTable = {
					count: 0,
					time: time(),
				};
			}
		}

		if (account.email?.endsWith('@')) {
			if ('password' in passwordOrToken || !Config.gapi_clientid) return false;
			const idToken = 'pass' in passwordOrToken ? passwordOrToken.pass : passwordOrToken.idToken;
			try {
				const ticket = await Session.oauth.verifyIdToken({
					idToken,
					audience: Config.gapi_clientid,
				});
				const payload = ticket.getPayload()!; // dunno why this would happen.
				if (payload.email?.toLowerCase() !== account.email.slice(0, -1).toLowerCase()) {
					throw new ActionError(
						`Wrong Google account for this Showdown account (${payload.email!} doesn't match this account)`
					);
				}
				return true;
			} catch {
				// throw new ActionError(`OAuth error: ${e}`);
				return false;
			}
		}

		if ('idToken' in passwordOrToken) return false;
		const password = 'pass' in passwordOrToken ? passwordOrToken.pass : passwordOrToken.password;
		let rehash = false;
		if (account.passwordhash) {
			const passwordhash = Session.sanitizeHash(account.passwordhash);
			if (!(await bcrypt.compare(password, passwordhash))) {
				if (throttleTable) {
					throttleTable.count++;
					await loginthrottle.update(ip, {
						count: throttleTable.count, lastuserid: userid, time: time(),
					});
				} else {
					await loginthrottle.insert({
						ip, count: 1, lastuserid: userid, time: time(),
					});
				}
				if (attempts) {
					attempts.count++;
					await loginattempts.update(userid, {
						count: attempts.count, time: time(),
					});
				} else {
					await loginattempts.insert({ userid, count: 1, time: time() });
				}
				return false;
			}
			// i don't know how often this is actually necessary. so let's make this configurable.
			if (Config.passwordNeedsRehash) {
				rehash = await Config.passwordNeedsRehash.call(this, userid, passwordhash);
			}
		} else {
			return false;
		}
		if (rehash) {
			// create a new password hash for the user
			const hash = await bcrypt.hash(password, Config.passwordCost);
			if (hash) {
				await users.update(userid, {
					passwordhash: hash, nonce: null,
				});
			}
		}
		return true;
	}
	async getUser(): Promise<User> {
		return await this.checkLoggedIn() ??
			new User(this.cookies.get('showdown_username'));
	}
	async checkLoggedIn() {
		const { sid } = this.context.body;
		if (sid) this.context.response.setHeader('Access-Control-Allow-Origin', '*');
		return User.fromSid(sid || this.cookies.get('sid'), this);
	}
	static sanitizeHash(pass: string) {
		// https://youtu.be/rnzMkJocw6Q?t=9
		// (php uses $2y, js uses $2b)
		if (pass.startsWith('$2y')) {
			pass = `$2b${pass.slice(3)}`;
		}
		return pass;
	}
}
