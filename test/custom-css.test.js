const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {Readable} = require('node:stream');
const {describe, it} = require('node:test');
const {CustomCSS} = require('../lib/custom-css.ts');

describe('Custom CSS', () => {
	const source = 'https://tour.example/custom.css';
	async function fixture(t) {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ps-custom-css-'));
		t.after(() => fs.rm(dir, {recursive: true, force: true}));
		return {...CustomCSS, directory: path.join(dir, 'customcss')};
	}

	it('uses the configured URL or the default custom.css on the server', () => {
		const server = {server: 'tour.example', port: 8000};
		assert.equal(CustomCSS.url(server), 'http://tour.example:8000/custom.css');
		assert.equal(CustomCSS.url({...server, port: 443}), 'https://tour.example:443/custom.css');
		assert.equal(CustomCSS.url({...server, customcss: source}), source);
	});

	it('caches for one hour, revalidates stale CSS, and reloads unconditionally on request', async t => {
		const cache = await fixture(t);
		const file = path.join(cache.directory, 'tour.css');
		const requests = [];
		cache.fetch = async (url, headers) => {
			assert.equal(url, source);
			requests.push(headers);
			if (headers['If-Modified-Since']) return {statusCode: 304};
			return {statusCode: 200, css: Buffer.from(requests.length === 1 ? 'body{color:red}' : 'body{color:blue}')};
		};
		const load = (invalidate = false) => cache.load('tour', source, invalidate);
		assert.equal((await load()).css.toString(), 'body{color:red}');
		assert.equal((await load()).css.toString(), 'body{color:red}');
		assert.equal(requests.length, 1);
		const old = new Date(Date.now() - 3_601_000);
		await fs.utimes(file, old, old);
		const revalidated = await load();
		assert.equal(revalidated.css.toString(), 'body{color:red}');
		assert(revalidated.expires > new Date());
		assert.equal(requests[1]['If-Modified-Since'], old.toUTCString());
		await load();
		assert.equal(requests.length, 2);
		assert.equal((await load(true)).css.toString(), 'body{color:blue}');
		assert.deepEqual(requests[2], {'User-Agent': 'PSCustomCSS/0.2 (server=tour; invalidate=1)'});
		assert.equal(await fs.readFile(file, 'utf8'), 'body{color:blue}');
	});

	it('preserves the original stylesheet bytes and caches an empty sheet on a manual 404', async t => {
		const cache = await fixture(t);
		const css = Buffer.from('/* Theme */\n.room:has(button) { --accent: blue; }\n');
		cache.request = async () => Object.assign(Readable.from([css]), {statusCode: 200, headers: {}});
		assert.deepEqual((await cache.load('tour', source, false)).css, css);
		cache.request = async () => Object.assign(Readable.from(['Not found']), {statusCode: 404, headers: {}});
		assert.equal((await cache.load('tour', source, true)).css.length, 0);
		assert.equal((await cache.load('tour', source, false)).css.length, 0);
		assert.equal((await cache.load('other', source, false)).css.length, 0);
		assert.equal((await fs.readFile(path.join(cache.directory, 'other.css'))).length, 0);
	});

	it('clears stale CSS on 404 and checks for a restored file after an hour', async t => {
		const cache = await fixture(t);
		const file = path.join(cache.directory, 'tour.css');
		await fs.mkdir(cache.directory);
		await fs.writeFile(file, 'body{}');
		await fs.utimes(file, 1, 1);
		cache.fetch = async () => ({statusCode: 404});
		assert.equal((await cache.load('tour', source, false)).css.length, 0);
		assert.equal(await fs.readFile(file, 'utf8'), '');

		const fetch = t.mock.method(cache, 'fetch', async () => ({statusCode: 200, css: Buffer.from('body{}')}));
		assert.equal((await cache.load('tour', source, false)).css.length, 0);
		assert.equal(fetch.mock.callCount(), 0);
		await fs.utimes(file, 1, 1);
		assert.equal((await cache.load('tour', source, false)).css.toString(), 'body{}');
		assert.equal(fetch.mock.calls[0].arguments[1]['If-Modified-Since'], undefined);
	});

	it('renews stale CSS for an hour on errors and reports failed manual reloads', async t => {
		const cache = await fixture(t);
		cache.request = async () => { throw new Error('offline'); };
		assert.equal(await cache.load('tour', source, false), null);
		await fs.mkdir(cache.directory);
		const file = path.join(cache.directory, 'tour.css');
		await fs.writeFile(file, 'body{}');
		await fs.utimes(file, 1, 1);
		const request = t.mock.method(cache, 'request', async () => (
			Object.assign(Readable.from([]), {statusCode: 500, headers: {}})
		));
		const start = Date.now();
		const result = await cache.load('tour', source, false);
		assert.equal(result.css.toString(), 'body{}');
		assert(result.expires.getTime() >= start + 3_600_000);
		assert.equal((await cache.load('tour', source, false)).css.toString(), 'body{}');
		assert.equal(request.mock.callCount(), 1);
		assert.equal(await cache.load('tour', source, true), null);
		assert.equal(request.mock.callCount(), 2);
		assert.equal(await fs.readFile(file, 'utf8'), 'body{}');
	});

	it('limits the total size across chunks before writing to the cache', async t => {
		const cache = await fixture(t);
		cache.request = async () => Object.assign(Readable.from([Buffer.alloc(2 * 1024 * 1024), Buffer.from('x')]), {
			statusCode: 200, headers: {},
		});
		await assert.rejects(cache.fetch(source, {}), /Custom CSS too large/);
	});

	it('checks each redirect destination and stops after five redirects', async t => {
		const cache = await fixture(t);
		const redirect = location => Object.assign(Readable.from([]), {statusCode: 302, headers: {location}});
		const request = t.mock.method(cache, 'request', async () => redirect('/redirect'));
		await assert.rejects(cache.fetch(source, {}), /Too many CSS redirects/);
		assert.equal(request.mock.callCount(), 6);
		assert.equal(request.mock.calls[1].arguments[0].href, 'https://tour.example/redirect');
		request.mock.restore();
		t.mock.method(cache, 'request', async () => redirect('https://127.0.0.1/'), {times: 1});
		await assert.rejects(cache.fetch(source, {}), /Private CSS address/);
		await assert.rejects(cache.fetch('http://[::1]/', {}), /Private CSS address/);
		await assert.rejects(cache.fetch('file:///custom.css', {}), /Invalid CSS URL/);
	});
});
