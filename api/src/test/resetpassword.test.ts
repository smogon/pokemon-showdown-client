import { strict as assert } from 'node:assert';
import { beforeEach, test } from './test-utils.ts';

import * as bcrypt from 'bcrypt';

import { sessions, users, usermodlog } from '../tables.ts';
import { Session, User } from '../../../lib/users.ts';
import { time } from '../utils.ts';

const userid = 'resettest';
const token = '0123456789abcdef0123456789abcd';
const ip = '192.0.2.1';

function resetPage(sid?: string) {
	const cookies = new Map<string, string>();
	const session = new Session({
		sid,
		getIp: () => ip,
		setSidCookie: value => { cookies.set('sid', value); },
	});
	return { session, cookies };
}

function addSession(sid: string, timeout = time() + 60) {
	return sessions.insert({ userid, sid, time: time(), timeout, ip });
}

void beforeEach(async () => {
	await sessions.deleteAll()``;
	await users.deleteAll()``;
	await usermodlog.deleteAll()``;
	await users.insert({ userid, username: 'Reset Test' });
	await addSession(token);
});

void test('only an unexpired reset token for the specified account can change its password', async () => {
	const { session } = resetPage();
	const expired = 'a'.repeat(30);
	const login = await bcrypt.hash('session secret', 4);
	await addSession(expired, time() - 1);
	await addSession(login);
	for (const invalid of ['', expired, login]) {
		assert.equal(await Session.getPasswordResetAccount(invalid), null);
		assert.equal(await session.resetPassword(invalid, userid, 'new password'), false);
	}
	assert.equal(await session.resetPassword(token, 'anotheruser', 'new password'), false);
	assert.equal((await Session.getPasswordResetAccount(token))?.username, 'Reset Test');
	assert.equal((await users.get(userid))?.passwordhash, null);
});

void test("a reset link works once and invalidates only that account's sessions and links", async () => {
	const { session, cookies } = resetPage();
	await addSession(await bcrypt.hash('session secret', 4));
	await addSession('b'.repeat(30));
	await users.insert({ userid: 'otheruser', username: 'Other User' });
	const other = await sessions.insert({
		userid: 'otheruser', sid: await bcrypt.hash('secret', 4), time: time(), timeout: time() + 60, ip,
	});
	const results = await Promise.all([
		session.resetPassword(token, userid, 'new password'),
		session.resetPassword(token, userid, 'new password'),
	]);
	assert.equal(results.filter(Boolean).length, 1);
	assert.equal(await Session.getPasswordResetAccount(token), null);
	assert.equal(await sessions.selectOne()`WHERE userid = ${userid}`, undefined);
	const otherSession = resetPage(`Other User,${other.insertId},secret`).session;
	assert.equal((await otherSession.getUser())?.id, 'otheruser');
	assert.equal(cookies.has('sid'), false);
	const user = await users.get(userid);
	assert(user?.passwordhash && await bcrypt.compare('new password', user.passwordhash));
	const log = await usermodlog.selectAll()``;
	assert.equal(log.length, 1);
	assert.equal(log[0].actorid, 'guest');
	assert.equal(log[0].ip, ip);
});

void test('a reset clears the legacy password and nonce', async () => {
	await users.update(userid, { password: 'legacy', nonce: 'nonce' });
	assert.equal(await User.getLoginMethod(userid), 'unavailable');
	assert(await resetPage().session.resetPassword(token, userid, 'new password'));
	const user = await users.get(userid);
	assert.equal(user?.password, null);
	assert.equal(user?.nonce, null);
	assert.equal(await User.getLoginMethod(userid), 'password');
});

void test('resetting your own password rotates your session cookie', async () => {
	const { insertId } = await addSession(await bcrypt.hash('secret', 4));
	const sid = `Reset Test,${insertId},secret`;
	const { session, cookies } = resetPage(sid);
	assert(await session.resetPassword(token, userid, 'new password'));
	assert.equal(await resetPage(sid).session.getUser(), null);
	const newSid = cookies.get('sid');
	assert(newSid);
	assert.equal((await resetPage(newSid).session.getUser())?.id, userid);
	assert.equal((await usermodlog.selectOne()``)?.actorid, userid);
});
