/**
 * Tests for loginserver actions.
 */
import { strict as assert } from 'node:assert';
import { once } from 'node:events';
import * as crypto from 'node:crypto';
import { after, before, suite, test, type TestContext } from 'node:test';

import * as bcrypt from 'bcrypt';

import { Config } from '../config-loader.ts';
import { Ladder } from '../ladder.ts';
import { Server } from '../server.ts';
import * as tables from '../tables.ts';
import { Session } from '../user.ts';
import { toID } from '../utils.ts';

const token = '42354y6dhgfdsretr';

void suite('Loginserver actions', () => {
	const server = new Server(null);
	void after(() => server.close());

	void test('Should properly log userstats and userstats history', async () => {
		const { result } = await server.request('updateuserstats', {
			users: '20',
			date: `${Date.now()}`,
			servertoken: token,
			serverid: 'showdown',
		});
		assert(result.actionsuccess);
	});

	void suite('Users features', () => {
		function useSigningKey(t: TestContext) {
			const oldKey = Config.privatekey;
			t.after(() => { Config.privatekey = oldKey; });
			Config.privatekey = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 })
				.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString();
		}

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
			const keyId = Config.challengekeyid;
			const separate = Session.unpackChallenge({ challenge: 'abc', challengekeyid: String(keyId) });
			assert.equal(separate.keyId, keyId);
			assert.equal(separate.challenge, 'abc');
			for (const delimiter of ['|', ';', '%7C']) {
				const challstr = [keyId, 'abc', 'test-token'].join(delimiter);
				const packed = Session.unpackChallenge({ challstr, challengekeyid: '0' });
				assert.equal(packed.keyId, keyId);
				assert.equal(packed.challenge, 'abc');
				assert.equal(packed.token, 'test-token');
			}
			for (const invalid of [`${keyId}.5`, `${keyId}abc`]) {
				assert.match(Session.unpackChallenge({ challenge: 'abc', challengekeyid: invalid }).error!, /invalid login key/);
				assert.match(Session.unpackChallenge({ challstr: `${invalid}|abc` }).error!, /invalid login key/);
			}
			assert.equal(Session.unpackChallenge({ challstr: '0|a,b' }).error, 'Corrupt challenge');
			assert.equal(Session.unpackChallenge({ challstr: '999999|abc' }).error, 'Unknown key ID');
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
			for (const name of ['methodunused', 'methodpassword', 'methodgoogle']) {
				assert.match(await lookup(name, { challstr: '0|abc' }), /^;;.*invalid login key/);
				assert.equal((await lookup(name, { challenge: 'abc' })).actionerror, 'The challenge is missing its key ID.');
			}
			assert.equal((await lookup('methodunused', { challengekeyid: String(Config.challengekeyid) })).actionerror,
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

		void test('login chooses a name without authenticating it', async t => {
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

			useSigningKey(t);
			const challstr = `${Config.challengekeyid}|abc`;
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
				const rejected = await requestLogin({ name, [field]: password, challstr: `${Config.challengekeyid}|abc` });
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

		void test('switching accounts requires valid credentials but not a valid assertion', async () => {
			const passwordhash = await bcrypt.hash('fixture-password', 4);
			for (const name of ['SwitchAlice', 'SwitchBob']) {
				await tables.users.insert({ userid: toID(name), username: name, passwordhash });
			}
			const alice = await requestLogin({ name: 'SwitchAlice', password: 'fixture-password' });
			const cookie = alice.response.headers.get('Set-Cookie')!.split(';')[0];
			const upkeep = async (sidCookie: string) => (await server.request('upkeep', {}, { cookie: sidCookie })).result;

			for (const field of ['password', 'pass']) {
				const failed = await requestLogin({
					name: 'SwitchBob', [field]: 'wrong', challstr: `${Config.challengekeyid}|abc`,
				}, { origin, cookie });
				assert.equal(failed.result.actionerror, 'Wrong password.');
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

			const oldClientId = Config.gapi_clientid;
			t.after(() => { Config.gapi_clientid = oldClientId; });
			Config.gapi_clientid = 'popup-client-fixture';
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

			useSigningKey(t);
			const legacyLogin = await requestLogin({
				name: 'PopupFixture', pass: 'google-fixture', challstr: `${Config.challengekeyid}|abc`,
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
