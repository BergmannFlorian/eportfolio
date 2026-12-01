import type { RequestHandler } from './$types';
import { verifyAccessToken } from '#lib/server/mcp/oauth.js';
import { handleMessage } from '#lib/server/mcp/server.js';

// MCP endpoint (Streamable HTTP, stateless, JSON responses), protected by OAuth 2.1:
// Authorization: Bearer <access token>. Without a valid token, the 401 points the client
// to the protected resource metadata, from which it discovers the authorization server
// and registers itself (src/routes/.well-known, src/routes/oauth). Not localized (see
// src/hooks.ts), never cached nor indexed.

const HEADERS = { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow' };

function reply(status: number, body?: unknown, extra: Record<string, string> = {}): Response {
	return new Response(body === undefined ? null : JSON.stringify(body), {
		status,
		headers: { ...HEADERS, ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...extra }
	});
}

const rpcError = (code: number, message: string) => ({ jsonrpc: '2.0', id: null, error: { code, message } });

export const POST: RequestHandler = async ({ request, url }) => {
	// Browsers send an Origin: only this site may call (DNS rebinding); Claude calls from servers
	const origin = request.headers.get('origin');
	if (origin && origin !== url.origin) return reply(403, rpcError(-32600, 'Forbidden origin'));

	const header = request.headers.get('authorization') ?? '';
	const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
	const caller = token ? await verifyAccessToken(token) : null;
	if (!caller) {
		const metadata = new URL('/.well-known/oauth-protected-resource/mcp', url.origin).href;
		return reply(401, rpcError(-32001, 'Missing or invalid access token'), {
			'WWW-Authenticate': `Bearer realm="mcp", resource_metadata="${metadata}"${token ? ', error="invalid_token"' : ''}`
		});
	}

	if (!request.headers.get('content-type')?.startsWith('application/json')) {
		return reply(415, rpcError(-32700, 'JSON expected'));
	}
	let message: unknown;
	try {
		message = await request.json();
	} catch {
		return reply(400, rpcError(-32700, 'Parse error'));
	}
	if (Array.isArray(message)) return reply(400, rpcError(-32600, 'Batches are not supported'));

	const response = await handleMessage(message, { clientName: caller.clientName });
	return response === null ? reply(202) : reply(200, response);
};

// No server-initiated stream and no session to close
export const GET: RequestHandler = () => reply(405, undefined, { Allow: 'POST' });
export const DELETE: RequestHandler = () => reply(405, undefined, { Allow: 'POST' });
