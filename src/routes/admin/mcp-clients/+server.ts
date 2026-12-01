import { error, json } from '@sveltejs/kit';
import { listConnectedClients, revokeClient } from '#lib/server/mcp/oauth.js';
import type { RequestHandler } from './$types';

// Apps the owner connected to the MCP server through OAuth: list and disconnect.
// Behind the admin session (src/hooks.server.ts).

export const GET: RequestHandler = async () =>
	json(await listConnectedClients(), { headers: { 'Cache-Control': 'no-store' } });

/** ?id=<client id>: removes the client, its tokens and codes */
export const DELETE: RequestHandler = async ({ url }) => {
	const id = url.searchParams.get('id') ?? '';
	if (!(await revokeClient(id))) error(404, 'Unknown client');
	return json({ ok: true });
};
