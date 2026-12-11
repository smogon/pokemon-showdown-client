/**
 * Request handling.
 *
 * @author mia-pi-git, Zarel
 */
import * as http from 'node:http';
import * as https from 'node:https';
import * as dns from 'node:dns';
import * as fs from 'node:fs';
import * as net from 'node:net';
import type { TLSSocket } from 'node:tls';
import * as module from 'node:module';
import * as pathModule from 'node:path';
import { toID, md5, parseGameOrigin } from './utils.ts';
import { Config } from './config-loader.ts';
import { actions } from './actions.ts';
import { ActionError, type User, Session } from './user.ts';
import IPTools from './ip-tools.ts';

export { ActionError };

const SERVER_LIST_PATH = pathModule.resolve(
	import.meta.dirname, process.env.NODE_TEST_CONTEXT ? 'test/fixtures/servers.json' : '../../config/servers.json'
);
const CRASHLOGGER_PATH = pathModule.resolve(
	import.meta.dirname, '../../caches/pokemon-showdown/dist/lib/crashlogger.js'
);

/**
 * API request output should not be valid JavaScript.
 * This is to protect against a CSRF-like attack. Imagine you have an API:
 *     https://example.com/getmysecrets.json
 * Which returns:
 *     {"yoursecrets": [1, 2, 3]}
 *
 * An attacker could trick a user into visiting a site overriding the
 * Array or Object constructor, and then containing:
 *     <script src="https://example.com/getmysecrets.json"></script>
 *
 * This could let them steal the secrets. In modern times, browsers
 * are protected against this kind of attack, but our `]` adds some
 * safety for older browsers.
 *
 * Adding `]` to the beginning makes sure that the output is a syntax
 * error in JS, so treating it as a JS file will simply crash and fail.
 */
export const DISPATCH_PREFIX = ']';

let requestLog: fs.WriteStream | null = null;
function logRequest(ip: string, start: number, body: any) {
	if (Config.logrequests) {
		if (!requestLog) {
			requestLog = fs.createWriteStream(Config.logrequests, { flags: 'a' });
		}
		requestLog.write(`${Date.now()}|ip:${ip}|act:${body.act}|${Date.now() - start}ms\n`);
	}
}

export interface ActionRequest {
	/** Name of the action */
	act: string;

	/** SID to make a request as a logged-in user (usually passed in cookies but can be passed here too) */
	sid?: string;
	servertoken?: string;
	serverid?: string;
	challengekeyid?: string;
	challenge?: string;
	challstr?: string;

	[k: string]: string | undefined;
}

export interface RegisteredServer {
	name: string;
	id: string;
	server: string;
	port: number;
	token?: string;
	skipipcheck?: boolean;
	ipcache?: string;
}

export type QueryHandler = (
	this: ActionContext, params: ActionRequest
) => { [k: string]: any } | string | Promise<{ [k: string]: any } | string>;

export class ActionContext {
	readonly request: http.IncomingMessage;
	readonly response: http.ServerResponse;
	readonly session: Session;
	readonly ActionError = ActionError;
	private userPromise?: Promise<User>;
	private prefix: string | null = null;
	readonly body: ActionRequest;
	useDispatchPrefix = true;
	constructor(req: http.IncomingMessage, res: http.ServerResponse, body: ActionRequest) {
		this.request = req;
		this.response = res;
		this.session = new Session(this);
		this.body = body;
	}
	getUser(): Promise<User> {
		if (!this.userPromise) this.userPromise = this.session.getUser();
		return this.userPromise;
	}
	async executeActions() {
		const body = this.body;
		const act = body.act;
		if (!act) throw new ActionError('Request needs an action - /api/[act] or JSON {act: [act]}', 404);
		const handler = actions[act];
		if (!handler) throw new ActionError(`Request type "${act}" was not recognized.`, 404);

		// the cookies are actually the only CSRF risk,
		// so there's no problem setting CORS
		// if they send it directly
		if (body.sid?.length) {
			this.setHeader('Access-Control-Allow-Origin', '*');
		}

		try {
			const result = await handler.call(this, body);

			if (result === null) return { code: 404 };

			return result;
		} catch (e: any) {
			if (e?.name?.endsWith('ActionError')) {
				return { actionerror: e.message };
			}

			for (const k of ['pass', 'password', 'idToken']) delete body[k];
			Server.crashlog(e, 'an API request', body);
			if (Config.devmode && Config.devmode === body.devmode) {
				throw new ActionError(e.stack + '\n' + JSON.stringify(body), 200);
			} else {
				throw new ActionError("Internal Server Error", 500);
			}
		}
	}
	static async getRequestBody(req: http.IncomingMessage) {
		let body = '';
		for await (const data of req) body += data;
		return body;
	}
	static sanitizeBody(body: any): ActionRequest {
		if (typeof body === 'string') return { act: body };
		if (typeof body !== 'object') throw new ActionError("Body must be an object or string", 400);
		if (!('act' in body)) body.act = ''; // we'll let the action handler throw the error
		for (const k in body) {
			body[k] = '' + body[k];
		}
		return body as ActionRequest;
	}
	static async getBody(req: http.IncomingMessage): Promise<ActionRequest | ActionRequest[]> {
		let result: { [k: string]: any } = this.parseURLRequest(req);

		let json;
		const bodyData = await this.getRequestBody(req);
		if (bodyData) {
			try {
				if (bodyData.startsWith('[') || bodyData.startsWith('{')) {
					json = bodyData;
				} else {
					Object.assign(result, Object.fromEntries(new URLSearchParams(bodyData)));
				}
			} catch {}
		}

		if (result.act === 'json' || !result.act) {
			json = result.json;
			result.act = '';
			delete result.json;
		}
		try {
			const jsonResult = JSON.parse(json);
			if (Array.isArray(jsonResult)) {
				return jsonResult.map(body => this.sanitizeBody({ ...result, ...body }));
			} else {
				result = Object.assign(result, jsonResult);
			}
		} catch {}
		return this.sanitizeBody(result);
	}
	static parseURLRequest(req: http.IncomingMessage) {
		if (!req.url) return {};
		const [pathname, params] = req.url.split('?');
		const act = pathname.split('/api/').slice(1).join('/api/');
		const result = params ? Object.fromEntries(new URLSearchParams(params)) : {};
		if (act) result.act = act;
		return result;
	}
	isSameOriginRequest() {
		const { headers, socket } = this.request;
		const rawOrigin = headers.origin;
		if (!rawOrigin) return false;
		if (headers['sec-fetch-site'] !== undefined) {
			return headers['sec-fetch-site'] === 'same-origin';
		}

		let rawHost = headers.host;
		let protocol = (socket as TLSSocket).encrypted ? 'https' : 'http';
		if (socket.remoteAddress && this.isTrustedProxy(socket.remoteAddress)) {
			const forwardedProtocol = headers['x-forwarded-proto'];
			const forwardedHost = headers['x-forwarded-host'];
			if (forwardedProtocol !== undefined) {
				if (forwardedProtocol !== 'http' && forwardedProtocol !== 'https') return false;
				protocol = forwardedProtocol;
			}
			if (forwardedHost !== undefined) {
				if (typeof forwardedHost !== 'string' || forwardedHost.includes(',')) return false;
				rawHost = forwardedHost;
			}
		}
		if (!rawHost) return false;
		const origin = URL.parse(rawOrigin);
		const target = URL.parse(`${protocol}://${rawHost}`);
		return !!origin && origin.protocol === protocol + ':' && origin.origin === target?.origin;
	}
	allowCORS(origin?: string) {
		if (!origin) origin = this.request.headers.origin || '*';
		this.setHeader('Access-Control-Allow-Origin', origin);
		this.setHeader('Access-Control-Allow-Credentials', 'true');
	}
	verifyCrossDomainRequest(): string {
		if (typeof this.prefix === 'string') return this.prefix;
		// No cross-domain multi-requests for security reasons.
		// No need to do anything if this isn't a cross-domain request.
		const origin = this.request.headers.origin;
		if (!origin) {
			return '';
		}

		let prefix = null;
		for (const [regex, host] of Config.cors) {
			if (!regex.test(origin)) continue;
			prefix = host;
		}
		if (prefix === null) {
			// Bogus request.
			return '';
		}

		// Valid CORS request.
		this.allowCORS(origin);
		this.prefix = prefix;
		return prefix;
	}
	setPrefix(prefix: string) {
		this.prefix = prefix;
	}
	isTrustedProxy(ip: string) {
		// account for shit like ::ffff:127.0.0.1
		const num = IPTools.ipToNumber(ip) || 0;
		return (
			ip === '::ffff:127.0.0.1' || ip === '127.0.0.1' ||
			Config.trustedproxies.some(f => IPTools.checkPattern(f, ip)) ||
			IPTools.privateRelayIPs.some(f => f.minIP <= num && num <= f.maxIP)
		);
	}
	_ip = '';
	getIp() {
		if (this._ip) return this._ip;
		let ip = this.request.socket.remoteAddress || "";
		if (this.isTrustedProxy(ip)) {
			const ips = `${this.request.headers['x-forwarded-for'] as any || ''}`.split(',').reverse();
			for (let proxy of ips) {
				proxy = proxy.trim();
				if (!this.isTrustedProxy(proxy)) {
					ip = proxy;
					break;
				}
			}
		}
		this._ip = ip;
		return ip;
	}
	setHeader(name: string, value: string | string[]) {
		this.response.setHeader(name, value);
	}
	async getHostForAssertion() {
		const { gameOrigin, serverid } = this.body;
		// Testclient gets to bypass the server restriction
		if (gameOrigin === undefined || gameOrigin === 'http://localhost:8080') {
			return (await this.getServer())?.server || 'sim3.psim.us';
		}
		const url = parseGameOrigin(gameOrigin, false);
		if (!url) throw new ActionError('Invalid game login origin.');

		// Like play.pokemonshowdown.com/crossdomain.php
		let id = url.hostname.slice(0, -'.psim.us'.length);
		if (id === 'insecure') id = 'showdown';
		if (id.endsWith('.insecure')) id = id.slice(0, -'.insecure'.length);
		if (id.endsWith('-afd')) id = id.slice(0, -'-afd'.length);
		if (!id || (serverid && serverid !== id)) {
			throw new ActionError('The game server does not match the login origin.');
		}
		// Fall back to hostname
		return SimServers.servers[id]?.server || url.hostname;
	}
	getServer(requireToken?: boolean) {
		return SimServers.getServer(this, requireToken);
	}
	async requireServer() {
		const server = await this.getServer(true);
		if (!server) {
			throw new ActionError(
				`This API can only be used by a registered server. Your IP (${this.getIp()}) is unrecognized. ` +
				`If your server is registered, you may need to set up token authentication.`
			);
		}
		return server;
	}
	async requireMainServer(mainServerId = Config.mainserver) {
		const server = await this.requireServer();
		if (!mainServerId) throw new ActionError(`Main server misconfigured`, 500);
		if (server.id !== mainServerId) throw new ActionError(`This API can only be used by the main server.`);
		return server;
	}
}

export const SimServers = new class SimServersT {
	servers: { [k: string]: RegisteredServer } = this.loadServers();
	hostCache = new Map<string, string>();
	constructor() {
		if (!process.env.NODE_TEST_CONTEXT) {
			fs.watchFile(SERVER_LIST_PATH, (curr, prev) => {
				if (curr.mtime > prev.mtime) {
					this.servers = this.loadServers();
				}
			});
		}
	}

	async getHost(server: string) {
		let result = this.hostCache.get(server);
		if (result) return result;
		const address = await new Promise<string>(resolve => {
			dns.resolve(server, (err, addresses) => {
				if (err) {
					// i don't like this. BUT we have to match behavior with
					// php's gethostbyname, which returns the host given if no results
					resolve(server);
				} else { // see above
					resolve(addresses[0] || server);
				}
			});
		});
		result = address;
		this.hostCache.set(server, result);
		return result;
	}
	async getServer(context: ActionContext, requireToken = false): Promise<RegisteredServer | null> {
		const serverid = toID(context.body.serverid);
		const server = this.servers[serverid];
		if (!server) return null;

		const ip = context.getIp();
		if (!server.skipipcheck && !server.token && serverid !== Config.mainserver) {
			if (!server.ipcache) {
				server.ipcache = await this.getHost(server.server);
			}
			if (ip !== server.ipcache) return null;
		}
		if (server.token && requireToken) {
			if (server.token !== md5(context.body.servertoken || '')) {
				throw new ActionError(`Invalid servertoken sent for requested serverid.`);
			}
		}
		return server;
	}
	loadServers(path = SERVER_LIST_PATH): { [k: string]: RegisteredServer } {
		if (!fs.existsSync(path)) return {};
		try {
			return JSON.parse(fs.readFileSync(path, 'utf8'));
		} catch (e: any) {
			if (!['ENOENT', 'ENOTDIR', 'ENAMETOOLONG'].includes(e.code)) throw e;
		}
		return {};
	}
};

export class Server {
	server: http.Server;
	httpsServer: https.Server | null;
	host: string;
	port: number;
	awaitingEnd?: () => void;
	closing?: Promise<void>;
	activeRequests = 0;
	constructor(port: number | null = (Config.port || 8000), host = (Config.bindaddress || "0.0.0.0")) {
		this.host = host;
		this.port = port || 0;

		this.server = http.createServer((req, res) => void this.handle(req, res));
		if (port !== null) this.server.listen(port, host);
		this.httpsServer = null;
		if (Config.ssl && port !== null) {
			this.httpsServer = https.createServer(Config.ssl, (req, res) => void this.handle(req, res));
			this.httpsServer.listen(Config.ssl.port || 8043);
		}
	}
	static crashlog(error: unknown, source = '', details = {}) {
		try {
			const require = module.createRequire(import.meta.url);
			const { crashlogger } = require(CRASHLOGGER_PATH);
			crashlogger(error, source, { ...details, date: new Date().toISOString() }, Config.crashguardemail);
		} catch (e) {
			// don't have data/pokemon-showdown built? something else went wrong? oh well
			console.log('CRASH', error);
			console.log('SUBCRASH', e);
		}
	}
	async handle(req: http.IncomingMessage, res: http.ServerResponse) {
		this.activeRequests++;
		res.setHeader('Content-Type', 'text/plain; charset=utf-8');
		let useDispatchPrefix = true;
		const startTime = Date.now();
		const body = await ActionContext.getBody(req);
		try {
			let result;
			if (Array.isArray(body)) {
				let context = new ActionContext(req, res, body[0]);

				if (body.length > 20) {
					if (!await context.getServer(true)) {
						throw new ActionError(`Only registered servers can send >20 requests at once.`, 403);
					}
				}

				result = [];
				for (const curBody of body) {
					if (context.body !== curBody) context = new ActionContext(req, res, curBody);
					result.push(await context.executeActions());
					logRequest(context.getIp(), startTime, body);
				}
				if (!context.useDispatchPrefix) useDispatchPrefix = false;
			} else {
				const context = new ActionContext(req, res, body);
				// turn undefined into null so it can be JSON stringified
				result = await context.executeActions() ?? null;
				logRequest(context.getIp(), startTime, body);
				if (!context.useDispatchPrefix) useDispatchPrefix = false;
			}
			this.ensureHeaders(res);
			res.writeHead(res.statusCode).end(this.stringify(result, useDispatchPrefix));
		} catch (e: any) {
			this.ensureHeaders(res);
			if (e?.name?.endsWith('ActionError')) {
				if (e.httpStatus) {
					res.writeHead(e.httpStatus).end('Error: ' + e.message);
				} else {
					res.writeHead(200).end(this.stringify({ actionerror: e.message }));
				}
			} else {
				Server.crashlog(e);
				res.writeHead(500).end("Internal Server Error");
			}
		}
		this.activeRequests--;
		if (!this.activeRequests) this.awaitingEnd?.();
	}
	async request(act: string, bodyData?: Partial<ActionRequest>, headers: http.IncomingHttpHeaders = {}) {
		const req = new http.IncomingMessage(new net.Socket());
		req.method = 'POST';
		req.headers = headers;
		const body = ActionContext.sanitizeBody({ act, ...bodyData });
		const context = new ActionContext(req, new http.ServerResponse(req), body);

		return { result: await context.executeActions() as any, context };
	}
	ensureHeaders(res: http.ServerResponse) {
		if (this.awaitingEnd) res.setHeader('Connection', 'close');
	}
	close() {
		if (this.closing) return this.closing;
		if (!this.server.listening && !this.activeRequests) return Promise.resolve();
		this.server.close();
		if (!this.activeRequests) return Promise.resolve();
		this.closing = new Promise<void>(resolve => {
			this.awaitingEnd = resolve;
		});
		return this.closing;
	}
	stringify(response: any, useDispatchPrefix = true) {
		if (typeof response === 'string') {
			return response; // allow ending with just strings;
		}
		// see DISPATCH_PREFIX
		return (
			(useDispatchPrefix ? DISPATCH_PREFIX : "") + JSON.stringify(response)
		);
	}
}

if (Config.loadprivaterelayips) void IPTools.loadPrivateRelayIPs();
