import { json } from '@sveltejs/kit';
import { SCOPE } from '#lib/server/mcp/oauth.js';
import type { RequestHandler } from './$types';

// Authorization server metadata (RFC 8414) of the MCP endpoint: Claude discovers here
// where to register, authorize and get tokens.
export const GET: RequestHandler = ({ url }) => {
	const at = (path: string) => new URL(path, url.origin).href;
	return json(
		{
			issuer: url.origin,
			// The consent page lives with the admin login (session guard, layout)
			authorization_endpoint: at('/admin/authorize'),
			token_endpoint: at('/oauth/token'),
			registration_endpoint: at('/oauth/register'),
			response_types_supported: ['code'],
			grant_types_supported: ['authorization_code', 'refresh_token'],
			code_challenge_methods_supported: ['S256'],
			token_endpoint_auth_methods_supported: ['none'],
			scopes_supported: [SCOPE]
		},
		{ headers: { 'Cache-Control': 'public, max-age=3600' } }
	);
};
