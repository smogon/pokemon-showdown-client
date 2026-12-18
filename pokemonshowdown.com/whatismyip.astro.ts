import type { APIRoute } from 'astro';

export const prerender = false;

export const GET: APIRoute = ({ clientAddress, request, url }) => {
	let body = clientAddress;
	if (url.searchParams.has('more')) {
		body += `\n\nX-Forwarded-For: ${request.headers.get('X-Forwarded-For')}`;
	}
	return new Response(body, {
		headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'private, no-store' },
	});
};
