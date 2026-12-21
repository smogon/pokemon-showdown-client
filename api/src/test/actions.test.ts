/**
 * Tests for loginserver actions.
 */
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import * as crypto from 'node:crypto';
import { after, before, suite, test } from './test-utils.ts';

import * as bcrypt from 'bcrypt';

import { APISession } from '../api-session.ts';
import { Config } from '../config-loader.ts';
import { Ladder } from '../ladder.ts';
import { Server } from '../server.ts';
import * as tables from '../tables.ts';
import { Session, type User } from '../../../lib/users.ts';
import { time, toID } from '../utils.ts';

const token = '42354y6dhgfdsretr';

void suite('Loginserver actions', () => {
	const server = new Server(null);
	const rsa = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
	const mlDsa = crypto.generateKeyPairSync('ml-dsa-44');
	const oldKeys = Config.privateKeys;
	void before(() => {
		Config.privateKeys = {
			4: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
			5: mlDsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
		};
	});
	void after(() => {
		Config.privateKeys = oldKeys;
		return server.close();
	});

	void test('Should properly log userstats and userstats history', async () => {
		const { result } = await server.request('updateuserstats', {
			users: '20',
			date: `${Date.now()}`,
			servertoken: token,
			serverid: 'showdown',
		});
		assert(result.actionsuccess);
	});

	void test('getassertion signs with the key requested by the game server', async () => {
		for (const [id, algorithm, keys] of [[4, 'RSA-SHA1', rsa], [5, null, mlDsa]] as const) {
			const { result } = await server.request('getassertion', {
				userid: 'signaturetest', challstr: `${id}|abc`,
			});
			const [data, signature] = result.split(';');
			assert.match(data, /^abc,signaturetest,1,/);
			assert(crypto.verify(algorithm, Buffer.from(data), keys.publicKey, Buffer.from(signature, 'hex')));
		}
	});

	void test('Smogon account links use the configured signing key', async t => {
		const { mainServerIP, smogonKeyId } = Config;
		t.after(() => { Object.assign(Config, { mainServerIP, smogonKeyId }); });
		Config.mainServerIP = '';
		Config.smogonKeyId = 5;
		const { result } = await server.request('smogon/validate', {
			username: 'SignatureTest', serverid: 'showdown', servertoken: token,
		});
		const signature = Buffer.from(result.signed_username, 'hex');
		assert(crypto.verify(null, Buffer.from('signaturetest'), mlDsa.publicKey, signature));
	});

	void test('Smogon signatures support Ed25519 and require complete hex', async t => {
		const oldKey = Config.smogonPublicKey;
		t.after(() => { Config.smogonPublicKey = oldKey; });
		const keys = crypto.generateKeyPairSync('ed25519');
		Config.smogonPublicKey = keys.publicKey.export({ type: 'spki', format: 'pem' }).toString();

		const data = 'signaturetest';
		const hash = crypto.sign(null, Buffer.from(data), keys.privateKey).toString('hex');
		const request = async (signature: string) =>
			(await server.request('smogon/assoc-ips', { data, hash: signature })).result;
		assert.deepEqual(await request(hash), { ips: {} });
		for (const invalid of [hash.slice(2), hash + '0', hash + 'zz']) {
			assert.equal((await request(invalid)).actionerror, 'Data not verified, access denied');
		}
	});

	void suite('Users features', () => {
		let origin: string;
		void before(async () => {
			server.server.listen(0, '127.0.0.1');
			await once(server.server, 'listening');
			const address = server.server.address();
			assert(address && typeof address === 'object');
			origin = `http://127.0.0.1:${address.port}`;
		});

		async function requestLogin(params: Record<string, string>, headers: Record<string, string> = { origin }) {
			const response = await fetch(origin + '/api/login', {
				method: 'POST', headers, body: new URLSearchParams(params),
			});
			const text = await response.text();
			assert.equal(text.charAt(0), ']');
			return { result: JSON.parse(text.slice(1)), response };
		}

		void test('the new login API requires a same-origin browser request', async () => {
			const fieldSets: Record<string, string>[] = [{}, { password: 'fixture' }, { idToken: 'fixture' }];
			for (const fields of fieldSets) {
				const { result, response } = await requestLogin({ name: 'LoginFixture', ...fields }, {
					origin: 'https://other.example',
				});
				assert.equal(response.status, 403);
				assert.match(result.actionerror, /same-origin/);
				assert.equal(response.headers.get('Set-Cookie'), null);
				assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
			}
			const invalidHeaders: Record<string, string>[] = [{}, { origin: 'null' }];
			for (const headers of invalidHeaders) {
				const { response } = await requestLogin({ name: 'LoginFixture', password: 'fixture' }, headers);
				assert.equal(response.status, 403);
			}
		});

		void test('legacy login accepts an Origin header and preserves its validation response', async () => {
			const { result, response } = await requestLogin({ name: 'LoginFixture', pass: '' }, {
				origin: 'https://client.example',
			});
			assert.equal(response.status, 200);
			assert.equal(result.actionerror, 'incorrect login data, you need "name" and "pass" fields');
			assert.equal(response.headers.get('Access-Control-Allow-Origin'), null);
		});

		void test('unpacks challenges with separate and packed keys', () => {
			const keyId = 4;
			const separate = APISession.unpackChallenge({ challenge: 'abc', challengekeyid: String(keyId) });
			assert.equal(separate.keyId, keyId);
			assert.equal(separate.challenge, 'abc');
			for (const delimiter of ['|', ';', '%7C']) {
				const challstr = [keyId, 'abc', 'test-token'].join(delimiter);
				const packed = APISession.unpackChallenge({ challstr, challengekeyid: '0' });
				assert.equal(packed.keyId, keyId);
				assert.equal(packed.challenge, 'abc');
				assert.equal(packed.token, 'test-token');
			}
			for (const invalid of [`${keyId}.5`, `${keyId}abc`, '0', '999999']) {
				assert.match(APISession.unpackChallenge({ challenge: 'abc', challengekeyid: invalid }).error!, /invalid login key/);
				assert.match(APISession.unpackChallenge({ challstr: `${invalid}|abc` }).error!, /invalid login key/);
			}
			assert.equal(APISession.unpackChallenge({ challstr: '0|a,b' }).error, 'Corrupt challenge');
		});

		void test('rejects requests containing both challenge fields, even when empty or equal', async () => {
			for (const [challstr, challenge] of [['abc', 'def'], ['abc', 'abc'], ['', 'abc'], ['abc', ''], ['', '']]) {
				const { result } = await server.request('upkeep', { challstr, challenge });
				assert.equal(result.actionerror, 'Please supply only one of challstr and challenge.');
			}
		});

		void test('getassertion reports login methods without a signing key ID', async () => {
			const lookup = async (userid: string, params = {}) =>
				(await server.request('getassertion', { userid, ...params })).result;
			await tables.users.insert({ userid: 'methodpassword', username: 'MethodPassword' });
			await tables.users.insert({ userid: 'methodgoogle', username: 'MethodGoogle', email: 'user@example.com@' });

			for (const name of ['method,password', 'method|password', 'method;password']) {
				assert.equal(await lookup(name), ";;Usernames can't contain a comma (,), vertical bar (|), or semicolon (;).");
			}
			assert.equal(await lookup('methodpassword'), ';');
			assert.equal(await lookup('methodgoogle'), ';;@gmail');
			assert.equal(await lookup('methodunused'), '');
			for (const name of ['Guest', 'Guest123']) {
				assert.equal(await lookup(name), ";;Your username cannot start with 'guest'.");
			}
			for (const name of ['methodunused', 'methodpassword', 'methodgoogle']) {
				assert.match(await lookup(name, { challstr: '0|abc' }), /^;;.*invalid login key/);
				assert.equal((await lookup(name, { challenge: 'abc' })).actionerror, 'The challenge is missing its key ID.');
			}
			assert.equal((await lookup('methodunused', { challengekeyid: '4' })).actionerror,
				'No challstr provided.');
		});

		void test('login, registration and name changes require a username', async () => {
			for (const result of [
				(await requestLogin({})).result,
				(await requestLogin({ name: '' })).result,
				(await server.request('register', {})).result,
				(await server.request('changeusername', {})).result,
			]) {
				assert.equal(result.actionerror, 'Please enter a username.');
			}
			const legacy = await requestLogin({ pass: 'fixture' });
			assert.equal(legacy.result.actionerror, 'incorrect login data, you need "name" and "pass" fields');
		});

		void test('login and registration reject usernames containing protocol delimiters', async () => {
			const message = "Usernames can't contain a comma (,), vertical bar (|), or semicolon (;).";
			for (const name of ['Ca,tra', 'Ca|tra', 'Ca;tra']) {
				const { result, response } = await requestLogin({ name, password: 'fixture' });
				assert.equal(result.actionerror, message);
				assert.equal(response.headers.get('Set-Cookie'), null);
			}
			const legacy = await requestLogin({ name: 'Ca,tra', pass: 'fixture' });
			assert.equal(legacy.result.actionerror, message);
			assert.equal(legacy.response.headers.get('Set-Cookie'), null);
			const registration = await server.request('register', { username: 'Ca,tra' });
			assert.equal(registration.result.actionerror, message);
		});

		void test('upkeep ignores remembered Guest names, including namelocked players', async () => {
			for (const name of ['Guest', 'Guest 123']) {
				const cookie = 'showdown_username=' + encodeURIComponent(name);
				const { result } = await server.request('upkeep', {}, { cookie });
				assert.deepEqual(result, { username: '', assertion: '', loggedin: false });
			}
		});

		void test('a remembered guest name does not authenticate a user', async () => {
			const name = 'RememberedUser';
			await tables.users.insert({ userid: toID(name), username: name, group: 2 });
			const cookie = 'showdown_username=' + name;
			const { result } = await server.request('upkeep', {}, { cookie });
			assert.deepEqual(result, { username: name, assertion: ';', loggedin: false });
			assert.equal((await server.request('replays/check-login', {}, { cookie })).result, '],');
		});

		void test('after expiry, only upkeep uses the remembered name to prompt for login', async () => {
			const username = 'RememberedGoogle';
			const userid = toID(username);
			await tables.users.insert({ userid, username, email: 'user@example.com@' });
			const now = time();
			const { insertId } = await tables.sessions.insert({
				userid, sid: await bcrypt.hash('secret', 4), time: now - 3600, timeout: now - 1, ip: '127.0.0.1',
			});
			const cookie = 'showdown_username=' + username;
			const sid = encodeURIComponent(`${username},${insertId},secret`);
			const { result } = await server.request('upkeep', {}, { cookie: `sid=${sid}; ${cookie}` });
			assert.deepEqual(result, { username, assertion: ';;@gmail', loggedin: false });
			const missing = await server.request('getassertion', {}, { cookie });
			assert.equal(missing.result, ';;Your username must contain at least one letter.');
			assert.equal((await server.request('getassertion', { userid }, { cookie })).result, ';;@gmail');
		});

		void test('registration sets a session cookie and changing the password rotates it', async () => {
			const username = 'CookieFixture';
			const password = 'fixture-password';
			const registration = await server.request('register', {
				username, password, cpassword: password, captcha: 'pikachu', challstr: '4|abc',
			});
			assert(registration.result.actionsuccess);
			const first = registration.context.response.getHeader('Set-Cookie');
			assert(typeof first === 'string');
			const originalCookie = first.split(';')[0];
			const upkeep = async (cookie: string) => (await server.request('upkeep', {}, { cookie })).result;
			assert.deepEqual(await upkeep(originalCookie), { username, loggedin: true, assertion: '' });

			const change = await server.request('changepassword', {
				oldpassword: password, password: 'new-password', cpassword: 'new-password',
			}, { cookie: originalCookie });
			assert(change.result.actionsuccess);
			const second = change.context.response.getHeader('Set-Cookie');
			assert(typeof second === 'string');
			assert.equal((await upkeep(originalCookie)).loggedin, false);
			assert.deepEqual(await upkeep(second.split(';')[0]), { username, loggedin: true, assertion: '' });
		});

		void test('logout clears the cookie and invalidates the session', async () => {
			const name = 'LogoutFixture';
			const password = 'fixture-password';
			const userid = toID(name);
			await tables.users.insert({ userid, username: name, passwordhash: await bcrypt.hash(password, 4) });
			const login = await requestLogin({ name, password });
			const cookie = login.response.headers.get('Set-Cookie')!.split(';')[0];
			const { context, result } = await server.request('logout', { userid }, { cookie });
			assert(result.actionsuccess);
			assert.match(String(context.response.getHeader('Set-Cookie')), /Max-Age=0/);
			assert.equal((await server.request('upkeep', {}, { cookie })).result.loggedin, false);
		});

		void test('an expired session triggers cleanup of all and only expired sessions', async t => {
			const now = time();
			t.mock.method(Date, 'now', () => now * 1000);
			const sid = await bcrypt.hash('secret', 4);
			const addSession = (userid: string, timeout: number) => tables.sessions.insert({
				userid, sid, time: now - 3600, timeout, ip: '127.0.0.1',
			});
			const expired = await addSession('expireduser', now - 1);
			const older = await addSession('otheruser', now - 60);
			const boundary = await addSession('otheruser', now);
			const active = await addSession('otheruser', now + 60);
			const cookie = 'sid=' + encodeURIComponent(`ExpiredUser,${expired.insertId},secret`);
			const { context, result } = await server.request('upkeep', {}, { cookie });
			assert.equal(result.loggedin, false);
			assert.equal(await tables.sessions.get(expired.insertId), undefined);
			assert.equal(await tables.sessions.get(older.insertId), undefined);
			assert(await tables.sessions.get(boundary.insertId));
			assert(await tables.sessions.get(active.insertId));
			assert.match(String(context.response.getHeader('Set-Cookie')), /Max-Age=0/);
		});

		void test('validateAssertion receives null for guests and the authenticated user after login', async t => {
			const oldHook = Config.validateAssertion;
			t.after(() => { Config.validateAssertion = oldHook; });
			const identities: (User | null)[] = [];
			Config.validateAssertion = (challengeToken, user, assertion) => {
				identities.push(user);
				return assertion;
			};
			const name = 'HookFixture';
			const password = 'fixture-password';
			const challstr = '4|abc';
			await tables.users.insert({ userid: toID(name), username: name, passwordhash: await bcrypt.hash(password, 4) });

			await requestLogin({ name: 'UnusedName', challstr });
			await requestLogin({ name, password, challstr });
			assert.equal(identities[0], null);
			assert.equal(identities[1]?.id, toID(name));
		});

		void test('game assertions use the authenticated user’s bot group', async () => {
			const name = 'BotFixture';
			const password = 'fixture-password';
			await tables.users.insert({
				userid: toID(name), username: name, group: 10, passwordhash: await bcrypt.hash(password, 4),
			});
			const { result } = await requestLogin({ name, password, challstr: '4|abc' });
			assert.match(result.assertion, /^abc,botfixture,10,/);
		});

		void test('login chooses a name without authenticating it', async () => {
			const login = async (name: string, params = {}) => (await requestLogin({ name, ...params })).result;
			await tables.users.insert({ userid: 'lookupgoogle', username: 'LookupGoogle', email: 'user@example.com@' });
			await tables.users.insert({ userid: 'lookuppassword', username: 'LookupPassword' });
			await tables.users.insert({ userid: 'lookupbanned', username: 'LookupBanned', banstate: 100 });
			assert.deepEqual(await login('LookupGoogle'), {
				status: 'google-required', curuser: { loggedin: false, username: 'LookupGoogle', userid: 'lookupgoogle' },
			});
			for (const name of ['LookupPassword', 'LookupGoogle']) {
				assert.match((await login(name, { challstr: '0|abc' })).actionerror, /invalid login key/);
			}
			assert.deepEqual(await login('LookupPassword'), {
				status: 'password-required', curuser: { loggedin: false, username: 'LookupPassword', userid: 'lookuppassword' },
			});
			assert.deepEqual(await login('LookupGuest'), {
				status: 'guest', curuser: { loggedin: false, username: 'LookupGuest', userid: 'lookupguest' },
			});
			assert.match((await login('LookupBanned')).actionerror, /no longer available/);
			assert.match((await login('LookupPassword', { password: '' })).actionerror, /password/i);
			assert.match((await login('LookupGoogle', { password: 'x', idToken: 'x' })).actionerror, /only one/);
			assert.match((await login('LookupGoogle', { pass: '', idToken: 'x' })).actionerror, /legacy API/);
			assert.equal((await login('LookupGuest', { challstr: 'abc' })).actionerror, 'The challenge is missing its key ID.');

			const challstr = '4|abc';
			const guest = await requestLogin({ name: 'LookupGuest', challstr });
			assert.equal(guest.result.status, 'guest');
			assert.match(guest.result.assertion, /^abc,lookupguest,1,\d+,sim3\.psim\.us;/);
			assert.equal(guest.response.headers.get('Set-Cookie'), null);

			const popup = (gameOrigin: string, serverid = '') =>
				login('LookupGuest', { challstr, gameOrigin, serverid });
			const origins = ['https://etheria.psim.us', 'https://etheria-afd.insecure.psim.us', 'http://localhost:8080'];
			for (const gameOrigin of origins) {
				const result = await popup(gameOrigin, 'etheria');
				assert.match(result.assertion, /^abc,lookupguest,1,\d+,despondos\.psim\.us;/);
			}
			assert.match((await popup('https://insecure.psim.us', 'showdown')).assertion, /,sim\.psim\.us;/);
			assert.match((await popup('https://etheria.psim.us')).assertion, /,despondos\.psim\.us;/);
			assert.match((await popup('https://side-game.psim.us')).assertion, /,side-game\.psim\.us;/);
			assert.match((await popup('https://etheria.psim.us', 'showdown')).actionerror, /does not match/);
			assert.match((await popup('http://localhost:8081', 'etheria')).actionerror, /Invalid game login origin/);
		});

		void test('disabled accounts cannot log in or resume a session', async t => {
			const name = 'StandingFixture';
			const userid = toID(name);
			const password = 'fixture-password';
			await tables.users.insert({ userid, username: name, passwordhash: await bcrypt.hash(password, 4), banstate: 30 });
			const login = await requestLogin({ name, password });
			assert.equal(login.result.status, 'signed-in');
			const cookie = login.response.headers.get('Set-Cookie')!.split(';')[0];
			assert.equal((await server.request('upkeep', {}, { cookie })).result.loggedin, true);

			await tables.users.update(userid, { banstate: 100 });
			const verify = t.mock.method(Session.prototype, 'verifyPassword');
			for (const field of ['password', 'pass', 'idToken']) {
				const rejected = await requestLogin({ name, [field]: password, challstr: '4|abc' });
				assert.equal(rejected.result.actionerror, 'Your username is no longer available.');
				assert.equal(rejected.response.headers.get('Set-Cookie'), null);
			}
			assert.equal(verify.mock.callCount(), 0);

			const getAccount = t.mock.method(tables.users, 'get');
			const restored = await server.request('upkeep', {}, { cookie });
			assert.equal(restored.result.loggedin, false);
			assert.match(String(restored.context.response.getHeader('Set-Cookie')), /Max-Age=0/);
			assert(getAccount.mock.callCount() <= 1);
		});

		void test('a session cannot outlive its account', async () => {
			const name = 'DeletedFixture';
			const userid = toID(name);
			const password = 'fixture-password';
			await tables.users.insert({ userid, username: name, passwordhash: await bcrypt.hash(password, 4) });
			const login = await requestLogin({ name, password });
			const cookie = login.response.headers.get('Set-Cookie')!.split(';')[0];
			await tables.users.delete(userid);
			const { context, result } = await server.request('upkeep', {}, { cookie });
			assert.equal(result.loggedin, false);
			assert.match(String(context.response.getHeader('Set-Cookie')), /Max-Age=0/);
		});

		void test('switching accounts requires valid credentials but not a valid assertion', async () => {
			const passwordhash = await bcrypt.hash('fixture-password', 4);
			for (const name of ['SwitchAlice', 'SwitchBob']) {
				await tables.users.insert({ userid: toID(name), username: name, passwordhash });
			}
			const alice = await requestLogin({ name: 'SwitchAlice', password: 'fixture-password' });
			const cookie = alice.response.headers.get('Set-Cookie')!.split(';')[0];
			const upkeep = async (sidCookie: string) => (await server.request('upkeep', {}, { cookie: sidCookie })).result;

			for (const [name, field, error] of [
				['Guest', 'pass', 'This username is not registered.'],
				['UnusedName', 'pass', 'This username is not registered.'],
				['SwitchBob', 'password', 'Wrong password.'],
				['SwitchBob', 'pass', 'Wrong password.'],
			]) {
				const failed = await requestLogin({
					name, [field]: 'wrong', challstr: '4|abc',
				}, { origin, cookie });
				assert.equal(failed.result.actionerror, error);
				assert.equal(failed.result.curuser, undefined);
				assert.equal(failed.response.headers.get('Set-Cookie'), null);
				const current = await upkeep(cookie);
				assert.equal(current.loggedin, true);
				assert.equal(current.username, 'SwitchAlice');
			}

			const mismatch = await requestLogin({
				name: 'SwitchBob', password: 'fixture-password', gameOrigin: 'https://etheria.psim.us', serverid: 'showdown',
			}, { origin, cookie });
			assert.match(mismatch.result.actionerror, /does not match/);
			assert.equal((await upkeep(cookie)).username, 'SwitchAlice');

			const bob = await requestLogin({
				name: 'SwitchBob', password: 'fixture-password', challstr: '0|abc',
			}, { origin, cookie });
			assert.match(bob.result.actionerror, /invalid login key/);
			assert.deepEqual(bob.result.curuser, { loggedin: true, username: 'SwitchBob', userid: 'switchbob' });
			assert.equal(bob.result.assertion, undefined);
			const newCookie = bob.response.headers.get('Set-Cookie')!.split(';')[0];
			const current = await upkeep(newCookie);
			assert.equal(current.loggedin, true);
			assert.equal(current.username, 'SwitchBob');
			assert.equal((await upkeep(cookie)).loggedin, false);
		});

		void test('Google popup callbacks require matching CSRF tokens and a Google-linked account', async t => {
			const url = origin + '/api/login/google';
			const post = (name: string, cookie: string, popup = 'fixture') => fetch(url, {
				method: 'POST', redirect: 'manual', headers: { Cookie: cookie },
				body: new URLSearchParams({
					state: new URLSearchParams({ name, origin: 'https://localhost.psim.us', popup }).toString(),
					credential: 'google-fixture', g_csrf_token: 'csrf-fixture',
				}),
			});
			await tables.users.insert({ userid: 'popupfixture', username: 'PopupFixture', email: 'fixture@example.com@' });
			const verify = t.mock.method(Session.oauth, 'verifyIdToken', () => ({
				getPayload: () => ({ email: 'fixture@example.com' }),
			}));
			for (const cookie of ['', 'g_csrf_token=wrong']) {
				const response = await post('PopupFixture', cookie);
				assert.equal(response.status, 403);
				assert.equal(response.headers.get('Set-Cookie'), null);
			}
			const unknown = await post('UnregisteredFixture', 'g_csrf_token=csrf-fixture', '');
			assert.equal(unknown.status, 303);
			assert.equal(new URL(unknown.headers.get('Location')!, url).searchParams.get('popup'), '');
			assert.match(unknown.headers.get('Location')!, /failed=google/);
			assert.equal(unknown.headers.get('Set-Cookie'), null);
			assert.equal(verify.mock.callCount(), 0);

			const disabled = await post('PopupFixture', 'g_csrf_token=csrf-fixture');
			assert.equal(disabled.headers.get('Set-Cookie'), null);
			assert.match(disabled.headers.get('Location')!, /failed=google/);
			assert.equal(verify.mock.callCount(), 0);

			const oldClientId = Config.googleClientId;
			t.after(() => { Config.googleClientId = oldClientId; });
			Config.googleClientId = 'popup-client-fixture';
			const wrongField = await requestLogin({ name: 'PopupFixture', password: 'google-fixture' });
			assert.equal(wrongField.result.actionerror, 'Wrong password.');
			assert.equal(verify.mock.callCount(), 0);
			const invalidName = await post('Popup,Fixture', 'g_csrf_token=csrf-fixture');
			assert.equal(invalidName.headers.get('Set-Cookie'), null);
			assert.equal(new URL(invalidName.headers.get('Location')!, url).searchParams.get('name'), 'Popup,Fixture');
			assert.equal(verify.mock.callCount(), 0);
			const success = await post('PopupFixture', 'g_csrf_token=csrf-fixture');
			assert.equal(success.status, 303);
			const next = new URL(success.headers.get('Location')!, url);
			assert.equal(next.pathname, '/login');
			assert.equal(next.searchParams.get('name'), 'PopupFixture');
			assert.equal(next.searchParams.get('origin'), 'https://localhost.psim.us');
			assert.equal(next.searchParams.get('popup'), 'fixture');
			assert(next.searchParams.has('submitted'));
			assert.match(success.headers.get('Set-Cookie')!, /^sid=PopupFixture%2C/);
			assert.equal(verify.mock.callCount(), 1);
			const tokenLogin = await requestLogin({ name: 'PopupFixture', idToken: 'google-fixture' });
			assert.equal(tokenLogin.result.status, 'signed-in');
			assert(tokenLogin.response.headers.get('Set-Cookie'));

			const legacyLogin = await requestLogin({
				name: 'PopupFixture', pass: 'google-fixture', challstr: '4|abc',
			});
			assert.match(legacyLogin.result.assertion, /^abc,popupfixture,/);
			assert.equal(legacyLogin.result.actionsuccess, true);
			assert(legacyLogin.response.headers.get('Set-Cookie'));
			assert.equal(verify.mock.callCount(), 3);
		});

		void test("Should register and log in a user, then change the user's password", async () => {
			await tables.users.delete('catra').catch(() => null);
			const registration = await server.request('register', {
				username: 'Catra',
				password: 'applesauce',
				cpassword: 'applesauce',
				captcha: 'pikachu',
				challstr: crypto.randomBytes(128).toString('hex'),
				challengekeyid: '1',
			});
			// note: actionsuccess is false here because test config has no signing key
			assert(registration.result.curuser.userid === 'catra');
			assert.equal(registration.result.curuser.username, 'Catra');
			const user = await tables.users.get('catra');
			assert(user?.passwordhash, 'User was not registered');
			assert.equal(user.username, 'Catra');
			assert.equal(bcrypt.getRounds(user.passwordhash), Config.passwordCost);

			const login = await server.request('login', {
				name: 'catra',
				pass: 'applesauce',
				challengekeyid: '1',
				challstr: crypto.randomBytes(128).toString('hex'),
			});
			assert(login.result.actionsuccess, 'User was not logged in');
			assert.equal(login.result.curuser.username, 'catra');
			assert(login.result.assertion.split(';').length > 1);

			const legacy = await requestLogin({ name: 'catra', pass: 'applesauce', challstr: 'abc' });
			assert.equal(legacy.result.actionerror, 'The challenge is missing its key ID.');
			const missing = await requestLogin({ name: 'catra', pass: 'applesauce' });
			assert.equal(missing.result.actionerror, 'No challstr provided.');
			assert.equal(missing.response.headers.get('Set-Cookie'), null);

			const setCookie = login.context.response.getHeader('Set-Cookie');
			assert(typeof setCookie === 'string');
			const cookieMatch = /^sid=([^;]+)/.exec(setCookie);
			assert(cookieMatch, 'Login did not set a session cookie');
			const sid = decodeURIComponent(cookieMatch[1]);
			const session = await tables.sessions.get(sid.split(',')[1]);
			assert(session);
			assert.equal(bcrypt.getRounds(session.sid), Config.sidCost);

			assert.equal((await server.request('getassertion', { sid })).result, '');
			const signedIn = await requestLogin({ name: 'CATRA', sid });
			assert.deepEqual(signedIn.result, {
				status: 'signed-in', curuser: { loggedin: true, username: 'Catra', userid: 'catra' },
			});
			assert.deepEqual((await requestLogin({ name: 'OtherName', sid })).result, {
				status: 'guest', curuser: { loggedin: false, username: 'OtherName', userid: 'othername' },
			});
			assert.equal((await requestLogin({ name: 'Catra', sid })).result.status, 'signed-in');
			const passwordLogin = await requestLogin({ name: 'Catra', password: 'applesauce' });
			assert.deepEqual(passwordLogin.result, {
				status: 'signed-in', curuser: { loggedin: true, username: 'Catra', userid: 'catra' }, actionsuccess: true,
			});
			assert(passwordLogin.response.headers.get('Set-Cookie'));

			const cookie = passwordLogin.response.headers.get('Set-Cookie')!.split(';')[0];
			const rename = (username: string) => server.request('changeusername', { username }, { cookie });
			for (const invalid of ['OtherName', ',,', 'Ca,T,ra', 'Ca|Tra', 'Ca;Tra']) {
				const rejected = await rename(invalid);
				assert(rejected.result.actionerror);
				assert.equal(rejected.context.response.getHeader('Set-Cookie'), undefined);
			}
			const renamed = await rename('CaTra');
			assert(renamed.result.actionsuccess);
			assert.equal((await tables.users.get('catra'))?.username, 'CaTra');
			const updatedCookie = renamed.context.response.getHeader('Set-Cookie');
			assert(typeof updatedCookie === 'string');
			assert.equal(updatedCookie.split(';')[0], cookie.replace('sid=Catra', 'sid=CaTra'));
			const restored = await requestLogin({ name: 'catra' }, { origin, cookie: updatedCookie.split(';')[0] });
			assert.deepEqual(restored.result.curuser, { loggedin: true, username: 'CaTra', userid: 'catra' });

			// The other browser still has its original session with the old spelling.
			// Older account records may also contain protocol delimiters.
			await tables.users.update('catra', { username: 'Ca,|;Tra' });
			const staleCookie = 'sid=' + cookieMatch[1];
			const upkeep = await server.request('upkeep', {}, { cookie: staleCookie });
			assert.equal(upkeep.result.username, 'CaTra');
			const repaired = upkeep.context.response.getHeader('Set-Cookie');
			assert(typeof repaired === 'string');
			const repairedCookie = repaired.split(';')[0];
			assert.equal(repairedCookie, staleCookie.replace('sid=catra', 'sid=CaTra'));
			const current = await server.request('upkeep', {}, { cookie: repairedCookie });
			assert.equal(current.result.loggedin, true);
			assert.equal(current.context.response.getHeader('Set-Cookie'), undefined);
			const testKey = await server.request('upkeep', { sid }, { cookie: staleCookie });
			assert.equal(testKey.result.username, 'CaTra');
			assert.equal(testKey.context.response.getHeader('Set-Cookie'), undefined);

			const { result } = await server.request('changepassword', {
				username: 'Catra',
				oldpassword: 'applesauce',
				cpassword: 'greyskull',
				password: 'greyskull',
				sid,
			});
			assert(result.actionsuccess, 'Received falsy success');

			const oldPasswordLogin = await server.request('login', {
				name: 'catra',
				pass: 'applesauce',
				challengekeyid: '1',
				challstr: crypto.randomBytes(128).toString('hex'),
			});
			assert.equal(oldPasswordLogin.result.actionerror, 'Wrong password.');

			const newPasswordLogin = await server.request('login', {
				name: 'catra',
				pass: 'greyskull',
				challengekeyid: '1',
				challstr: crypto.randomBytes(128).toString('hex'),
			});
			assert(newPasswordLogin.result.actionsuccess, 'User could not log in with the new password');
		});
	});

	// prepreplay no longer exists
	// void test('Should prepare replays', async () => {
	// 	await tables.replayPrep.delete('gen8randombattle-3096').catch(() => null);
	// 	await server.request('prepreplay', {
	// 		id: 'gen8randombattle-3096',
	// 		loghash: 'ec4730e807719f9b94327f4b5ab28034',
	// 		p1: 'Adora',
	// 		p2: 'Catra',
	// 		format: 'gen8randombattle',
	// 		rating: '1500',
	// 		hidden: '',
	// 		private: '0',
	// 		serverid: 'showdown',
	// 		servertoken: token,
	// 		inputlog: [
	// 			'>version 3eeccb002ecc608fb66c25b6abb3ef87f667f8b6',
	// 			'>version-origin a5d3aaee353a60c91076162238b2a6d09c284165',
	// 			'>start {"formatid":"gen8randombattle","seed":[17049,48118,24089,21353],"rated":"Rated battle"}',
	// 			'>player p1 {"name":"Adora","avatar":"169","rating":1000,"seed":[14989,14520,19847,43935]}',
	// 			'>player p2 {"name":"Catra","avatar":"miapi.png","rating":1069,"seed":[35058,54063,46942,19311]}',
	// 		].join('\n'),
	// 	});
	// 	const cached = await tables.replayPrep.get('gen8randombattle-3096');
	// 	assert(cached, 'Could not locate entry for prepped replay');
	// });

	void suite('Ladder', () => {
		void test('Should update the ladder', async () => {
			for (const id of ['catra', 'adora']) {
				await tables.ladder.deleteOne()`WHERE userid = ${id} AND formatid = ${'gen1randombattle'}`;
			}
			const { result } = await server.request('ladderupdate', {
				serverid: 'showdown',
				servertoken: token,
				p1: 'Catra',
				p2: 'Adora',
				format: 'gen1randombattle',
				score: '1',
			});
			assert(result.p1rating.elo === 1040, 'Received winner elo of ' + result.p1rating.elo);
			assert(result.p2rating.elo === 1000, 'Received loser elo of ' + result.p2rating.elo);
		});

		void test('Should fetch the MMR for a given user', async () => {
			const ladder = new Ladder('gen5randombattle');
			const p1 = 'shera';
			const p2 = 'catra';
			for (const player of [p1, p2]) {
				await tables.ladder.deleteAll()`WHERE userid = ${toID(player)} AND formatid = ${ladder.formatid}`;
			}
			const [p1rating] = await ladder.addMatch(p1, p2, 1);
			const { result } = await server.request('mmr', {
				format: 'gen5randombattle',
				user: 'shera',
				serverid: 'showdown',
				servertoken: token,
			});
			assert.strictEqual(p1rating.elo, result, `Expected elo ${p1rating.elo}, got ${result}`);
		});
	});
});
