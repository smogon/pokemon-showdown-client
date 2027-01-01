import type { APIRoute } from 'astro';
import { toID } from '../../api/src/utils.ts';
import { Servers } from '../../lib/servers.ts';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
	const servers = await Servers.load();
	const id = toID(params.id);
	const server = servers.byId[id];
	const headers = { 'Access-Control-Allow-Origin': '*' };
	if (!server) return Response.json(null, { status: 404, headers });
	if (server.banned) return Response.json({ host: '', id, banned: true }, { headers });
	return Response.json({
		host: server.server, id, banned: false, port: server.port, altport: server.altport,
	}, { headers });
};
