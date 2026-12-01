import { json } from '@sveltejs/kit';
import { OAuthError, exchange, rateLimited } from '#lib/server/mcp/oauth.js';
import type { RequestHandler } from './$types';

// Token endpoint: authorization code (with PKCE) or refresh token → access + refresh tokens.
// Called server to server with a form body and no Origin: exempted from the CSRF check
// of src/hooks.server.ts (the code, its PKCE verifier or the refresh token authenticate it).
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	const headers = { 'Cache-Control': 'no-store', Pragma: 'no-cache' };
	if (rateLimited(`token:${getClientAddress()}`, 30)) {
		return json({ error: 'slow_down', error_description: 'Too many requests' }, { status: 429, headers });
	}
	if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
		return json({ error: 'invalid_request', error_description: 'Form body expected' }, { status: 400, headers });
	}
	try {
		const form = new URLSearchParams(await request.text());
		return json(await exchange(form), { headers });
	} catch (cause) {
		if (cause instanceof OAuthError) {
			return json({ error: cause.error, error_description: cause.description }, { status: cause.status, headers });
		}
		throw cause;
	}
};
