/**
 * Session, but with features currently only available to API server.
 * (Namely, functions about login assertions.)
 */
import { Config } from './config-loader.ts';
import type { ActionContext, ActionRequest } from './server.ts';
import { ladder, users } from './tables.ts';
import { ActionError, Session, User } from './user.ts';
import { toID, time, signAsync } from './utils.ts';

const LOGINTIME_INTERVAL = 24 * 60 * 60;

interface AssertionChallenge {
	keyId?: number;
	challenge: string;
	token?: string;
	prefix: string;
	serverHost: string;
	error?: string;
}

export class APISession extends Session {
	readonly context: ActionContext;
	readonly cookies: ReadonlyMap<string, string>;

	constructor(context: ActionContext) {
		const cookies = APISession.parseCookie(context.request.headers.cookie);
		super({
			sid: context.body.sid || cookies.get('sid'),
			getIp: () => context.getIp(),
			setSidCookie(value, maxAge) {
				context.setHeader(
					'Set-Cookie',
					`sid=${encodeURIComponent(value)}; Max-Age=${maxAge}; Domain=${Config.routes.root}; Path=/; Secure; SameSite=None`
				);
			},
		});
		this.context = context;
		this.cookies = cookies;
	}
	private static parseCookie(cookieString?: string) {
		const list = new Map<string, string>();
		if (!cookieString) return list;
		const parts = cookieString.split(';');
		for (const part of parts) {
			const cookie = part.trim();
			const separator = cookie.indexOf('=');
			if (separator < 0) continue;
			try {
				list.set(cookie.slice(0, separator), decodeURIComponent(cookie.slice(separator + 1)));
			} catch {}
		}
		return list;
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
		if (Config.compromisedKeys.includes(keyId)) {
			return { ...parsed, error: (
				`This server is using login key ${keyId}, which is no longer supported. ` +
				`Please tell the server operator to update their config.js file.`
			) };
		}
		if (Config.challengeKeyId !== keyId) return { ...parsed, error: 'Unknown key ID' };
		return parsed;
	}
	async getChallenge(
		params: ActionRequest,
		{ prefix = '', requireChallenge }: { prefix?: string, requireChallenge?: boolean | 'packed' } = {}
	): Promise<AssertionChallenge> {
		const { rawChallenge, ...parsed } = APISession.unpackChallenge(params, requireChallenge);
		const serverHost = await this.context.getHostForAssertion();
		return { ...parsed, prefix, serverHost };
	}
	async getLegacyAssertion(request: { userid: string, user: User | null, challenge: AssertionChallenge }) {
		const result = await this.getAssertion(request);
		if ('actionerror' in result) return ';;' + result.actionerror;
		if (result.status === 'password-required') return ';';
		if (result.status === 'google-required') return ';;@gmail';
		return result.assertion || '';
	}
	async getAssertion({ userid, user, challenge }: {
		userid: string, user: User | null, challenge: AssertionChallenge,
	}): Promise<
		{ actionerror: string } |
		{ status: 'guest' | 'signed-in' | 'google-required' | 'password-required', assertion?: string }
		> {
		if (challenge.error) return { actionerror: challenge.error };
		if (userid.startsWith('guest')) {
			return { actionerror: 'Your username cannot start with \'guest\'.' };
		} else if (userid.length > 18) {
			return { actionerror: 'Your username must be less than 19 characters long.' };
		} else if (!User.isUseridAllowed(userid)) {
			return { actionerror: 'Your username contains disallowed text.' };
		}
		const ip = this.context.getIp();
		const forceUsertype = Config.autoLockIPs.includes(ip) ? '5' : '';
		const { serverHost } = challenge;
		const signedIn = user?.id === userid;
		let userType;

		if (signedIn) {
			const userData = await users.get(userid, ['banstate', 'registertime', 'logintime']);
			const { banstate, registertime, logintime } = userData || {
				banstate: 0, registertime: 0, logintime: 0,
			};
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
				} else if (user.group === 10) {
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
		} else {
			if (userid.length < 1 || !/[a-z]/.test(userid)) {
				return { actionerror: 'Your username must contain at least one letter.' };
			}
			const method = await User.getLoginMethod(userid);
			if (method === 'unavailable') return { actionerror: 'Your username is no longer available.' };
			if (method) return { status: `${method}-required` };

			// Unregistered username.
			userType = forceUsertype || '1';
		}
		const status = signedIn ? 'signed-in' : 'guest';
		if (challenge.keyId === undefined) return { status };

		let data = `${challenge.prefix}${challenge.challenge},${userid},${userType},${time()},${serverHost}`;
		if (Config.validateAssertion) {
			data = await Config.validateAssertion.call(this, challenge.token, user, data, serverHost);
		}

		return { status, assertion: data + ';' + await signAsync('RSA-SHA1', data, Config.privateKey) };
	}
}
