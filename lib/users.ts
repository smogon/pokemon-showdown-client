/**
 * Users and sessions
 *
 * Handles authentication, renaming, etc.
 *
 * @author Zarel, mia-pi-git
 */

import type { APIContext } from 'astro';
import * as bcrypt from 'bcrypt';
import { Config } from '../api/src/config-loader.ts';
import * as crypto from 'node:crypto';
import * as gal from 'google-auth-library';
import { SQL } from '../api/src/database.ts';
import { toID, time } from '../api/src/utils.ts';
import {
	loginthrottle, loginattempts, sessions, users, usermodlog,
} from '../api/src/tables.ts';

const SID_DURATION = 2 * 7 * 24 * 60 * 60;

/**
 * Using this regex on the `sid` column is the only way to tell password
 * resets apart from real sessions in the `ntbb_sessions` table.
 * TODO: literally anything else
 */
const PASSWORD_RESET_TOKEN = /^[a-f0-9]{30}$/;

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
	readonly name: string;
	readonly id: string;
	readonly group: number;
	constructor(name: string, group = 0) {
		this.name = name;
		this.id = toID(name);
		this.group = group;
	}
	static nameError(name?: string | null): string | null {
		if (!name) return 'Please enter a username.';
		return /[,|;]/.test(name) ? "Usernames can't contain a comma (,), vertical bar (|), or semicolon (;)." : null;
	}
	static validateName(name?: string): asserts name is string {
		const error = User.nameError(name);
		if (error) throw new ActionError(error);
	}
	static async getLoginMethod(name: string) {
		const account = await users.get(toID(name));
		if (!account) return null;
		if (account.banstate >= 100 || (account.password && account.nonce)) return 'unavailable';
		return account.email?.endsWith('@') ? 'google' : 'password';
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
		for (const term of User.getBannedNameTerms()) {
			if (typeof term === 'object' ? term.test(userid) : userid.includes(term)) {
				return false;
			}
		}
		return true;
	}
	static wordfilter(user: string) {
		for (const term of User.getBannedNameTerms()) {
			user = user.replace(term, '*');
		}
		return user;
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

interface SessionOptions {
	sid?: string;
	getIp(): string;
	setSidCookie(value: string, maxAge: number): void;
}

export class Session {
	private readonly options: SessionOptions;
	private userPromise?: Promise<User | null>;
	sid = '';
	sessionNum = 0;

	constructor(options: SessionOptions) {
		this.options = options;
	}
	static fromAstro(page: Pick<APIContext, 'cookies' | 'clientAddress'>) {
		return new Session({
			sid: page.cookies.get('sid')?.value,
			getIp: () => page.clientAddress,
			setSidCookie(value, maxAge) {
				page.cookies.set('sid', value, { maxAge, domain: Config.routes.root, path: '/', secure: true, sameSite: 'none' });
			},
		});
	}
	getUser(): Promise<User | null> {
		if (!this.userPromise) this.userPromise = this.loadUser();
		return this.userPromise;
	}
	private async loadUser() {
		const parts = this.options.sid?.split(',');
		if (parts?.length !== 3) return null;
		const [name, num, sid] = parts;
		const sessionNum = parseInt(num);
		this.sid = sid;
		if (!sessionNum) return null;

		const now = time();
		const row = await sessions.get(sessionNum, SQL`sid, timeout, userid`);
		if (!row || !(await bcrypt.compare(sid, row.sid))) {
			this.deleteCookie();
			return null;
		}
		if (row.userid !== toID(name)) return null;
		if (row.timeout < now) {
			await sessions.deleteAll()`WHERE timeout < ${now}`;
			this.deleteCookie();
			return null;
		}

		const account = await users.get(row.userid, ['username', 'group', 'banstate']);
		if (!account || account.banstate >= 100) {
			this.deleteCookie();
			return null;
		}
		const displayName = account.username && toID(account.username) === row.userid ?
			account.username.replace(/[,|;]/g, '') : name;
		this.sessionNum = sessionNum;
		return new User(displayName, account.group);
	}
	makeSid() {
		if (Config.makeSid) return Config.makeSid.call(this);
		return crypto.randomBytes(24).toString('hex');
	}

	private deleteCookie() {
		this.sessionNum = 0;
		this.options.setSidCookie(this.sid ? `,,${this.sid}` : '', 0);
	}
	async updateCookie() {
		const user = await this.getUser();
		if (!this.sid) {
			if (user) return this.deleteCookie();
			this.sid = await this.makeSid();
		}
		const cookie = (user ? `${user.name},${this.sessionNum}` : ',') + `,${this.sid}`;
		this.options.setSidCookie(cookie, 31363200);
	}

	async getRecentRegistrationCount(period: number) {
		const ip = this.options.getIp();
		const timestamp = time() - period;
		const result = await users.selectOne<{ regcount: number }>(
			SQL`COUNT(*) AS regcount`
		)`WHERE \`ip\` = ${ip} AND \`registertime\` > ${timestamp}`;
		return result?.['regcount'] || 0;
	}
	async addUser(username: string, password: string) {
		const hash = await bcrypt.hash(password, Config.passwordCost);
		const userid = toID(username);
		const ip = this.options.getIp();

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
		const userid = toID(name);
		const account = await users.get(userid);
		if (!account) throw new ActionError('This username is not registered.');
		// THIS IS ACTUALLY IMPORTANT TO CHECK HERE. DO NOT DELETE. -Zarel
		if (account.banstate >= 100) throw new ActionError('Your username is no longer available.');
		const verified = await this.verifyPassword(account, passwordOrToken);
		if (!verified) {
			throw new ActionError('Wrong password.');
		}
		await this.logout();
		return this.createSession(new User(name, account.group));
	}
	private setUser(user: User) {
		this.userPromise = Promise.resolve(user);
	}
	async changeUsername(username: string) {
		const user = await this.getUser();
		if (!user) throw new ActionError('Your session has expired. Please log in again.');
		if (toID(username) !== user.id) throw new ActionError("You're not logged in as that user.");
		const result = await users.update(user.id, { username });
		this.setUser(new User(username, user.group));
		await this.updateCookie();
		return result;
	}
	private async createSession(user: User) {
		const now = time();
		const ip = this.options.getIp();
		this.sid = await this.makeSid();
		const res = await sessions.insert({
			userid: user.id,
			sid: await bcrypt.hash(this.sid, Config.sidCost),
			time: now,
			timeout: now + SID_DURATION,
			ip,
		});
		if (!res.insertId) throw new ActionError('Could not log in.');
		this.sessionNum = res.insertId;
		this.setUser(user);
		await this.updateCookie();
		return user;
	}
	async logout(deleteCookie = false) {
		await this.getUser();
		if (!this.sessionNum) return;
		await sessions.delete(this.sessionNum);
		this.userPromise = Promise.resolve(null);
		this.sid = '';
		this.sessionNum = 0;
		if (deleteCookie) this.deleteCookie();
	}
	static oauth = new gal.OAuth2Client();
	static async getPasswordResetAccount(token: string) {
		if (!PASSWORD_RESET_TOKEN.test(token)) return null;
		const row = await sessions.selectOne(['userid'])`WHERE sid = ${token} AND timeout >= ${time()}`;
		if (!row) return null;
		return users.get(row.userid, ['userid', 'username']);
	}
	async resetPassword(token: string, userid: string, pass: string) {
		if (!PASSWORD_RESET_TOKEN.test(token)) return false;
		const result = await sessions.deleteOne(
		)`WHERE sid = ${token} AND userid = ${userid} AND timeout >= ${time()}`;
		if (!result.affectedRows) return false;
		return this.changePassword(userid, pass);
	}
	async changePassword(name: string, pass: string) {
		const userid = toID(name);
		const user = await this.getUser();

		const userData = await users.get(userid);
		if (!userData) return false;

		const entry = `Password changed from: ${userData.passwordhash || ''}`;
		await usermodlog.insert({
			userid, actorid: user?.id || 'guest', date: time(), ip: this.options.getIp(), entry,
		});
		const passwordhash = await bcrypt.hash(pass, Config.passwordCost);
		await users.update(userid, {
			passwordhash, password: null, nonce: null,
		});
		await sessions.deleteAll()`WHERE userid = ${userid}`;
		if (user?.id === userid && userData.banstate < 100) {
			this.sid = '';
			await this.createSession(user);
		}
		return true;
	}
	async verifyPassword(
		account: { userid: string, email: string | null, passwordhash: string | null },
		passwordOrToken: PasswordOrToken | { pass: string }
	) {
		const ip = this.options.getIp();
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
			if ('password' in passwordOrToken || !Config.googleClientId) return false;
			const idToken = 'pass' in passwordOrToken ? passwordOrToken.pass : passwordOrToken.idToken;
			try {
				const ticket = await Session.oauth.verifyIdToken({
					idToken,
					audience: Config.googleClientId,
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
	static sanitizeHash(pass: string) {
		// php uses $2y, js uses $2b
		if (pass.startsWith('$2y')) {
			pass = `$2b${pass.slice(3)}`;
		}
		return pass;
	}
}
