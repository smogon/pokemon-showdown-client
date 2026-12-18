import type { APIRoute } from 'astro';
import { Servers } from '../lib/servers.ts';

export const prerender = false;

export const GET: APIRoute = ({ params, url }) => {
	const [serverid, ...room] = (params.path || '').split('/');

	const host = url.searchParams.get('host') ?? serverid.replace(/%3A/gi, ':');
	const roomid = url.searchParams.get('roomid') ?? room.join('/');

	if (!host || host === '0') return new Response('No host specified', { status: 400 });
	if (!/^[a-zA-Z0-9_.:=-]+$/.test(host)) return new Response('Invalid host', { status: 400 });

	return Response.redirect(`https://${Servers.encodeHost(host)}.psim.us/${roomid}`);
};
