const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const {describe, it} = require('node:test');
const {Servers} = require('../lib/servers.ts');

describe('Server registry files', () => {
	async function tempRegistry(t) {
		const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'ps-servers-'));
		t.after(() => fs.rm(dir, {recursive: true, force: true}));
		return path.join(dir, 'servers.json');
	}

	it('creates a missing registry', async t => {
		const file = await tempRegistry(t);
		const servers = await Servers.load(file);
		await servers.save();
		assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), {});
	});

	it('preserves fields and permissions on update', async t => {
		const file = await tempRegistry(t);
		const tour = {id: 'tour', name: 'Tour', server: 'tour.example', port: 8000, owner: 'alice'};
		await fs.writeFile(file, JSON.stringify({tour}));
		await fs.chmod(file, 0o640);
		const servers = await Servers.load(file);
		servers.byId.tour.port = 8001;
		await servers.save();
		assert.deepEqual(JSON.parse(await fs.readFile(file, 'utf8')), {tour: {...tour, port: 8001}});
		if (process.platform !== 'win32') assert.equal((await fs.stat(file)).mode & 0o777, 0o640);
	});

	it('publishes one complete snapshot when saves overlap', async t => {
		const file = await tempRegistry(t);
		const a = {a: {id: 'a', server: 'a.example', port: 8000}};
		const b = {b: {id: 'b', server: 'b.example', port: 8001}};
		await Promise.all([new Servers(a, file).save(), new Servers(b, file).save()]);
		const servers = await Servers.load(file);
		assert.deepEqual(servers.byId, servers.byId.a ? a : b);
		assert.deepEqual(await fs.readdir(path.dirname(file)), ['servers.json']);
	});

	it('removes the temporary file if the rename fails', async t => {
		const file = await tempRegistry(t);
		await fs.mkdir(file);
		await assert.rejects(new Servers({}, file).save(), {syscall: 'rename'});
		assert.deepEqual(await fs.readdir(path.dirname(file)), ['servers.json']);
	});
});

describe('Server registration', () => {
	it('accepts plain addresses and both generations of psim.us links', () => {
		assert.deepEqual(Servers.parseLocation('Example.com'), {server: 'example.com', port: 8000});
		for (const location of [
			'sim-1.example.com:8001',
			'http://sim-1.example.com-8001.psim.us/',
			'https://sim---1-example-com--8001.psim.us/lobby',
			'http://sim---1-example-com--8001.insecure.psim.us/',
		]) {
			assert.deepEqual(Servers.parseLocation(location), {server: 'sim-1.example.com', port: 8001});
		}
	});

	it('rejects invalid hosts and ports', () => {
		for (const location of ['localhost', 'example..com', '-bad.example', 'example.com:abc', 'example.com:0', 'example.com:65536']) {
			assert.equal(Servers.parseLocation(location), null, location);
		}
	});

	it('treats constructor like any other server ID', () => {
		const servers = new Servers({});
		const server = {id: 'constructor', server: 'tour.example', port: 8000};
		assert.equal(servers.byId[server.id], undefined);
		servers.byId[server.id] = server;
		assert.equal(servers.resolve(server.id, 'http:').server, server);
		delete servers.byId[server.id];
		assert.equal(servers.byId[server.id], undefined);
	});
});

describe('Server details JSON', () => {
	const {GET} = require('../pokemonshowdown.com/servers/[id].json.astro.ts');

	it('only exposes connection details, even for servers with tokens', async t => {
		const tour = {id: 'tour', server: 'tour.example', port: 8000, altport: 80, token: 'private', owner: 'alice'};
		const servers = new Servers({tour});
		t.mock.method(Servers, 'load', async () => servers);
		const response = await GET({params: {id: 'Tour'}});
		assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
		assert.deepEqual(await response.json(), {host: 'tour.example', id: 'tour', banned: false, port: 8000, altport: 80});

		tour.banned = 'reason';
		const banned = await GET({params: {id: 'tour'}});
		assert.deepEqual(await banned.json(), {host: '', id: 'tour', banned: true});
	});

	it('returns a readable JSON null for an unknown server', async t => {
		t.mock.method(Servers, 'load', async () => new Servers({}));
		const response = await GET({params: {id: 'unknown'}});
		assert.equal(response.status, 404);
		assert.equal(response.headers.get('Access-Control-Allow-Origin'), '*');
		assert.equal(await response.json(), null);
	});
});

describe('Server subdomains', () => {
	it('encodes a hostname and port in a single subdomain', () => {
		const subdomain = Servers.encodeHost('sim-1.example.com:8001');
		assert.equal(subdomain, 'sim---1-example-com--8001');
		assert.deepEqual(Servers.decodeHost(subdomain), {host: 'sim-1.example.com', port: 8001});
	});

	it('leaves the configured port alone when no port is encoded', () => {
		assert.deepEqual(Servers.decodeHost('example-com'), {host: 'example.com'});
		assert.deepEqual(Servers.decodeHost('sim-1.example.com'), {host: 'sim-1.example.com'});
	});

	it('accepts both old and new localhost URLs', () => {
		assert.deepEqual(Servers.decodeHost('localhost-8000'), {host: 'localhost', port: 8000});
		assert.deepEqual(Servers.decodeHost('localhost--8000'), {host: 'localhost', port: 8000});
	});
});

describe('Server lookup', () => {
	const registry = {
		tour: {id: 'tour', server: 'tour.example', port: 8000, httpsport: 9443, altport: 8001},
		local: {id: 'local', server: 'localhost', port: 8000},
	};
	const servers = new Servers(registry);

	it('prefers an exact server ID over decoding the address', () => {
		const other = {id: 'tour-example', server: 'other.example', port: 8000};
		const otherServers = new Servers({...registry, [other.id]: other});
		assert.equal(otherServers.resolve(other.id, 'http:').server, other);
	});

	it('uses the registered port for the requested protocol', () => {
		assert.equal(servers.resolve('tour', 'http:').port, 8000);
		assert.equal(servers.resolve('tour', 'https:').port, 9443);
		assert.equal(servers.resolve('local', 'https:').port, 443);
	});

	it('honors a port included in the registered hostname', () => {
		const legacy = {id: 'legacy', server: 'legacy.example:8111', port: 8000};
		const result = new Servers({legacy}).resolve('legacy', 'http:');
		assert.equal(result.host, 'legacy.example');
		assert.equal(result.port, 8111);
	});

	it('redirects encoded addresses matching any registered port', () => {
		assert.equal(servers.resolve('tour-example', 'http:').redirectId, 'tour');
		for (const port of [8000, 9443, 8001]) {
			const result = servers.resolve('tour-example--' + port, 'https:');
			assert.equal(result.redirectId, 'tour');
			assert.equal(result.port, port);
		}
	});

	it('keeps unmatched ports and localhost connections direct', () => {
		assert.equal(servers.resolve('tour-example--8080', 'http:').redirectId, undefined);
		assert.equal(servers.resolve('localhost--8000', 'https:').redirectId, undefined);
	});
});
