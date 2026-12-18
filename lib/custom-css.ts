import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import * as fs from 'node:fs/promises';
import * as http from 'node:http';
import * as https from 'node:https';
import { BlockList } from 'node:net';
import type { Server } from './servers.ts';

const HOUR = 60 * 60 * 1000;
const MAX_CSS_SIZE = 2 * 1024 * 1024;

// block requests to the local network
const blocked = new BlockList();
blocked.addSubnet('0.0.0.0', 8);
blocked.addSubnet('10.0.0.0', 8);
blocked.addSubnet('100.64.0.0', 10);
blocked.addSubnet('127.0.0.0', 8);
blocked.addSubnet('169.254.0.0', 16);
blocked.addSubnet('172.16.0.0', 12);
blocked.addSubnet('192.0.0.0', 24);
blocked.addSubnet('192.168.0.0', 16);
blocked.addSubnet('198.18.0.0', 15);
blocked.addSubnet('224.0.0.0', 3);
blocked.addSubnet('2001::', 32, 'ipv6');
blocked.addSubnet('2002::', 16, 'ipv6');
const globalIPv6 = new BlockList();
globalIPv6.addSubnet('2000::', 3, 'ipv6');

export const CustomCSS = {
	directory: import.meta.dirname + '/../config/customcss',

	url(server: Server) {
		const protocol = server.port === 443 ? 'https' : 'http';
		return server.customcss || `${protocol}://${server.server}:${server.port}/custom.css`;
	},

	async request(url: URL, headers: Record<string, string>, signal: AbortSignal) {
		if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Invalid CSS URL');
		const { address, family } = await lookup(url.hostname.replace(/^\[|\]$/g, ''), { order: 'ipv4first' });
		if (blocked.check(address, family === 6 ? 'ipv6' : 'ipv4') ||
			(family === 6 && !globalIPv6.check(address, 'ipv6'))) {
			throw new Error('Private CSS address');
		}

		const client = url.protocol === 'https:' ? https : http;
		return new Promise<http.IncomingMessage>((resolve, reject) => {
			client.get(url, {
				headers, signal, agent: false, family,
				// don't relookup `host` so requests to local network stay blocked
				lookup: (host, options, callback) => callback(null, address, family),
			}, resolve).on('error', reject);
		});
	},

	async fetch(source: string, headers: Record<string, string>) {
		const signal = AbortSignal.timeout(60_000);
		let url = new URL(source);
		for (let redirects = 0; redirects <= 5; redirects++) {
			const response = await this.request(url, headers, signal);
			const { statusCode = 0, headers: { location } } = response;
			if (statusCode !== 200) {
				response.destroy();
				if (statusCode === 304 || statusCode === 404) return { statusCode };
				if (!location || ![301, 302, 303, 307, 308].includes(statusCode)) {
					throw new Error(`CSS request failed: ${statusCode}`);
				}
				url = new URL(location, url);
				continue;
			}
			const chunks: Buffer[] = [];
			let size = 0;
			for await (const chunk of response) {
				size += chunk.length;
				if (size > MAX_CSS_SIZE) throw new Error('Custom CSS too large');
				chunks.push(chunk);
			}
			return { statusCode, css: Buffer.concat(chunks) };
		}
		throw new Error('Too many CSS redirects');
	},

	async load(serverId: string, source: string, invalidate: boolean) {
		// serverId should already be sanitized, so it's usable as a filename
		const file = `${this.directory}/${serverId}.css`;
		const cached = await fs.stat(file).catch(error => {
			if (error?.code !== 'ENOENT') throw error;
		});
		const headers: Record<string, string> = {
			'User-Agent': `PSCustomCSS/0.2 (server=${serverId}${invalidate ? '; invalidate=1' : ''})`,
		};
		if (cached && !invalidate) {
			const expires = new Date(cached.mtimeMs + HOUR);
			if (new Date() < expires) return { css: await fs.readFile(file), expires };
			if (cached.size) headers['If-Modified-Since'] = cached.mtime.toUTCString();
		}

		const response = await this.fetch(source, headers).catch(() => null);
		const now = new Date();
		const expires = new Date(now.getTime() + HOUR);
		if (!response || (response.statusCode !== 200 && response.statusCode !== 404)) {
			if (invalidate || !cached) return null;
			// if not 200 (OK) or 404 (not found): treat as error
			// just keep serving the previously cached CSS file
			// (304 cached isn't an error but should be treated the same way)
			await fs.utimes(file, now, now);
			return { css: await fs.readFile(file), expires };
		}

		// if 404 (not found): cache an empty stylesheet and don't check again for an hour
		const css = response.css ?? Buffer.alloc(0);
		await fs.mkdir(this.directory, { recursive: true });
		const temp = file + '.' + randomUUID() + '.new';
		try {
			await fs.writeFile(temp, css);
			await fs.rename(temp, file);
		} catch (error) {
			await fs.unlink(temp).catch(() => {});
			throw error;
		}
		return { css, expires };
	},
};
