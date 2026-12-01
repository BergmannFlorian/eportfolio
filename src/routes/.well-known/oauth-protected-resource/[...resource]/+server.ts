import { error, json } from '@sveltejs/kit';
import { SCOPE } from '#lib/server/mcp/oauth.js';
import type { RequestHandler } from './$types';

// Protected resource metadata (RFC 9728) of the MCP endpoint, at
// /.well-known/oauth-protected-resource/mcp (and without the suffix): its authorization server.
export const GET: RequestHandler = ({ params, url }) => {
	if (params.resource !== '' && params.resource !== 'mcp') error(404, 'Not found');
	return json(
		{
			resource: new URL('/mcp', url.origin).href,
			authorization_servers: [url.origin],
			bearer_methods_supported: ['header'],
			scopes_supported: [SCOPE],
			resource_name: 'Portfolio de Florian Bergmann'
		},
		{ headers: { 'Cache-Control': 'public, max-age=3600' } }
	);
};
