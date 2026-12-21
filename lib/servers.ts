import type { APIContext } from 'astro';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import { toID } from '../api/src/utils.ts';
import routes from '../config/routes.json' with { type: 'json' };

const registryPath = import.meta.dirname + '/../config/servers.json';

export interface Server {
	id: string;
	name: string;
	server: string;
	port: number;
	httpsport?: number;
	altport?: number;
	customcss?: string;
	/** comma-delimited list of owner userids */
	owner?: string;
	token?: string;
	hidden?: boolean;
	banned?: string | boolean;
}

type ServerRegistry = { [serverId: string]: Server };

export class Servers {
	readonly byId: ServerRegistry;
	private readonly path: string;

	constructor(byId: ServerRegistry, path = registryPath) {
		this.byId = Object.setPrototypeOf(byId, null);
		this.path = path;
	}

	static async load(path = registryPath) {
		try {
			const data = await fs.readFile(path, 'utf8');
			return new Servers(JSON.parse(data), path);
		} catch (error) {
			if ((error as any)?.code === 'ENOENT') return new Servers({}, path);
			throw error;
		}
	}

	/** Encode `example.com:8000` -> `example-com--8000` for use in a .psim.us subdomain. */
	static encodeHost(host: string) {
		// Keep in sync with pokemon-showdown/server/static/index.html.
		return host.replace(/[-=]/g, '---').replace(/\./g, '-').replace(/:/g, '--');
	}

	/** Decode `example-com--8000` -> `{ host: "example.com", port: 8000 }`. */
	static decodeHost(host: string) {
		// Older localhost URLs used a single dash before the port.
		host = host.replace(/^localhost-([0-9]+)$/, 'localhost--$1');
		if (!host.includes('.')) {
			// Decode ---- as :: before treating --- as a literal hyphen.
			host = host.replace(/\b----\b/g, '::').replace(/---/g, '=')
				.replace(/--/g, ':').replace(/-/g, '.').replace(/=/g, '-');
		}
		const match = /^(.*):([0-9]+)$/.exec(host);
		if (!match) return { host };
		return { host: match[1], port: Number(match[2]) || undefined };
	}

	/** Accept a server address or a link to an unregistered server on psim.us. */
	static parseLocation(location: string) {
		let address = location.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/?#]/)[0];
		if (address.endsWith('.psim.us')) {
			address = address.slice(0, -'.psim.us'.length).replace(/\.insecure$/, '');
		}
		// Older URLs looked like `example.com-8000.psim.us`
		if (address.includes('.')) address = address.replace(/-(\d+)$/, ':$1');
		const decoded = Servers.decodeHost(address);
		const host = decoded.host;
		if (!host.includes('.') || host.length > 253) return null;
		if (!host.split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return null;
		if ('port' in decoded && (!decoded.port || decoded.port > 65535)) return null;
		return { server: host, port: decoded.port ?? 8000 };
	}

	static link(id: string) {
		const host = id === 'showdown' ? routes.client : `${id}.psim.us`;
		return { host, href: id === 'showdown' ? `//${host}` : `http://${host}` };
	}

	static async readForm({ request, url }: APIContext) {
		const origin = request.headers.get('origin');
		// Apache may receive HTTP from the site's HTTPS reverse proxy.
		if (origin !== url.origin && origin !== 'https://' + url.host) {
			return new Response('access denied', { status: 403 });
		}
		const form = await request.formData().catch(() => null);
		if (!form) return new Response('invalid form', { status: 400 });
		const fields: Record<string, string> = Object.create(null);
		for (const [key, value] of form) {
			if (typeof value !== 'string') return new Response('invalid form', { status: 400 });
			fields[key] = value.trim();
		}
		return {
			act: fields.act,
			name: fields.name,
			id: toID(fields.id),
			loc: fields.loc,
			owner: fields.owner?.split(',').map(toID).filter(Boolean).join(','),
			message: fields.message,
		};
	}

	/** Not concurrency safe. It's never been a problem in the past, don't worry about it. */
	async save() {
		const data = JSON.stringify(this.byId, null, 4);
		const stat = await fs.stat(this.path).catch(error => {
			if (error?.code !== 'ENOENT') throw error;
		});
		const temp = this.path + '.' + randomUUID() + '.new';
		const file = await fs.open(temp, 'wx', 0o600);
		try {
			await file.writeFile(data).finally(() => file.close());
			if (stat) await fs.chmod(temp, stat.mode & 0o777);
			await fs.rename(temp, this.path);
		} catch (error) {
			await fs.unlink(temp);
			throw error;
		}
	}

	values() {
		return Object.values(this.byId);
	}

	resolve(id: string, protocol: 'http:' | 'https:') {
		const server = this.byId[id];
		if (server) {
			if (server.banned) return { server, host: id };

			// Legacy entries may include a port in the hostname.
			const { host, port } = Servers.decodeHost(server.server);
			const configuredPort = protocol === 'https:' ? server.httpsport : server.port;
			return { server, host, port: port ?? configuredPort ?? 443 };
		}

		const defaultPort = protocol === 'https:' ? 443 : 8000;
		const { host, port = defaultPort } = Servers.decodeHost(id);
		const match = host === 'localhost' ? undefined : this.values().find(candidate =>
			candidate.server === host && (candidate.port === port || candidate.httpsport === port || candidate.altport === port)
		);
		return { host, port, redirectId: match?.id };
	}
}
