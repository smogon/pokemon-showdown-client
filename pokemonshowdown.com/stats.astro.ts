import type { APIRoute } from 'astro';

export const prerender = false;

export const GET: APIRoute = () => Response.redirect('http://www.pikalytics.com/');
