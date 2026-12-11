import type { APIContext } from 'astro';
import { TeamsDB } from './teams.inc.ts';

export const prerender = false;

export async function GET({ params }: APIContext) {
	const headers = { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' };
	const team = await TeamsDB.get(params.id);
	if (!team) return new Response('Team not found.', { status: 404, headers });
	return new Response(TeamsDB.export(team.team), { headers });
}
