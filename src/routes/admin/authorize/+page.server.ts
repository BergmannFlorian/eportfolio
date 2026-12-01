import { fail, redirect } from '@sveltejs/kit';
import { OAuthError, callback, createCode, parseAuthorization } from '#lib/server/mcp/oauth.js';
import type { Actions, PageServerLoad } from './$types';

// OAuth consent page of the MCP server (authorization_endpoint). Behind the admin session:
// signed out, the guard of src/hooks.server.ts saves the request and sends the owner to the
// login, which comes back here. The form posts to the same URL, query included.

export const load: PageServerLoad = async ({ url }) => {
	try {
		const request = await parseAuthorization(url.searchParams);
		return { valid: true as const, client: request.client.name, redirectHost: new URL(request.redirectUri).host };
	} catch (cause) {
		// Never redirect to an unverified client: show the problem instead
		if (cause instanceof OAuthError) return { valid: false as const, reason: cause.description };
		throw cause;
	}
};

export const actions: Actions = {
	default: async ({ request, url, locals }) => {
		let authorization;
		try {
			authorization = await parseAuthorization(url.searchParams);
		} catch (cause) {
			if (cause instanceof OAuthError) return fail(400, { reason: cause.description });
			throw cause;
		}
		const decision = (await request.formData()).get('decision');
		if (decision === 'allow' && locals.admin) {
			const code = await createCode(authorization, locals.admin.userId);
			// External on purpose: a registered Claude callback (checked by parseAuthorization)
			redirect(303, callback(authorization, { code }, url.origin), { external: true });
		}
		redirect(303, callback(authorization, { error: 'access_denied' }, url.origin), { external: true });
	}
};
