import { json } from '@sveltejs/kit';
import { OAuthError, rateLimited, registerClient } from '#lib/server/mcp/oauth.js';
import type { RequestHandler } from './$types';

// Dynamic Client Registration (RFC 7591): Claude registers itself before asking for the
// owner's authorization. Public clients only; redirect URIs limited to Claude callbacks.
export const POST: RequestHandler = async ({ request, getClientAddress }) => {
	if (rateLimited(`register:${getClientAddress()}`)) {
		return json({ error: 'slow_down', error_description: 'Too many registrations' }, { status: 429 });
	}
	try {
		const body: unknown = await request.json().catch(() => null);
		const client = await registerClient(body);
		return json(
			{
				client_id: client.id,
				client_id_issued_at: client.issuedAt,
				client_name: client.name,
				redirect_uris: client.redirectUris,
				grant_types: ['authorization_code', 'refresh_token'],
				response_types: ['code'],
				token_endpoint_auth_method: 'none'
			},
			{ status: 201, headers: { 'Cache-Control': 'no-store' } }
		);
	} catch (cause) {
		if (cause instanceof OAuthError) {
			return json({ error: cause.error, error_description: cause.description }, { status: cause.status });
		}
		throw cause;
	}
};
