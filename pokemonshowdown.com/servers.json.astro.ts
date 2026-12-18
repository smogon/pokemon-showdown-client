import type { APIRoute } from 'astro';
import { userstats } from '../api/src/tables.ts';
import { AsyncCache } from '../lib/async-cache.ts';
import { Servers } from '../lib/servers.ts';

export const prerender = false;

type ServerEntry = { id: string, name: string, uri: string, usercount: number };

const serverList = new AsyncCache(10 * 60_000, async () => {
	const servers = await Servers.load();
	const rows = await userstats.selectAll(
		['serverid', 'usercount']
	)` WHERE serverid = 'showdown' OR date >= ${Date.now() - 30 * 60_000}`;
	const counts = new Map(rows.map(row => [row.serverid, row.usercount]));
	const entries: ServerEntry[] = [];
	for (const { id, name, hidden } of servers.values()) {
		const usercount = counts.get(id);
		if (hidden || usercount === undefined) continue;
		const uri = Servers.link(id).href;
		entries.push({ id, name, uri, usercount });
	}
	return entries.sort((a, b) =>
		Number(b.id === 'showdown') - Number(a.id === 'showdown') || b.usercount - a.usercount
	);
});

export const GET: APIRoute = async () => {
	return Response.json(await serverList.get(), { headers: { 'Access-Control-Allow-Origin': '*' } });
};
