import type { APIRoute } from 'astro';
import { TeamsDB } from './teams.inc.ts';

export const prerender = false;

export const GET: APIRoute = async ({ params }) => {
	const team = await TeamsDB.get(params.id);
	return Response.json(team, {
		status: team ? 200 : 404,
		headers: { 'Cache-Control': 'private, no-store' },
	});
};
