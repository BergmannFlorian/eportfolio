import { json } from '@sveltejs/kit';
import { listPending } from '#lib/server/mcp/proposals.js';
import type { RequestHandler } from './$types';

// Pending project proposals (sent through /mcp), with the choices of the decision dialog.
// Behind the admin session (src/hooks.server.ts).
export const GET: RequestHandler = async () =>
	json(await listPending(), { headers: { 'Cache-Control': 'no-store' } });
