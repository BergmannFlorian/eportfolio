import type { Handle } from '@sveltejs/kit/hooks';
import { SESSION_COOKIE, getSession } from '#lib/server/auth/index.js';
import { OAUTH_NEXT_COOKIE } from '#lib/server/mcp/oauth.js';
import { paraglideMiddleware } from '#lib/paraglide/server.js';
import { deLocalizeUrl, localizeHref } from '#lib/paraglide/runtime.js';

const isAdmin = (pathname: string) => pathname === '/admin' || pathname.startsWith('/admin/');
// Reachable without a full session (the login itself, and logout with an expired session)
const PUBLIC_ADMIN = new Set(['/admin/login', '/admin/logout']);

// CSRF: SvelteKit's own origin check is turned off (csrf.trustedOrigins: ['*'] in
// vite.config.ts) because it refuses form posts without an Origin header, which is how
// Claude calls the OAuth token endpoint, server to server. The same check runs here,
// for every other path.
const CSRF_EXEMPT = new Set(['/oauth/token']);
const FORM_TYPES = new Set(['application/x-www-form-urlencoded', 'multipart/form-data', 'text/plain']);

function isCrossSiteForm(request: Request, url: URL): boolean {
	if (!['POST', 'PUT', 'PATCH', 'DELETE'].includes(request.method)) return false;
	const type = request.headers.get('content-type')?.split(';')[0].trim().toLowerCase();
	if (type && !FORM_TYPES.has(type)) return false;
	return request.headers.get('origin') !== url.origin;
}

// Localized URL routing (/en/…) is handled by `reroute` in src/hooks.ts;
// here we set the request locale and the document lang attribute.
export const handle: Handle = ({ event, resolve }) => {
	if (isCrossSiteForm(event.request, event.url) && !CSRF_EXEMPT.has(event.url.pathname)) {
		return new Response(`Cross-site ${event.request.method} form submissions are forbidden`, { status: 403 });
	}

	return paraglideMiddleware(event.request, async ({ locale }) => {
		const pathname = deLocalizeUrl(event.url).pathname;

		// Only requests carrying the cookie (i.e. the owner) touch the session table
		const token = event.cookies.get(SESSION_COOKIE);
		event.locals.admin = token ? await getSession(token) : null;

		// Guard in the hook (not in a layout load) so form actions are covered too
		if (isAdmin(pathname) && !PUBLIC_ADMIN.has(pathname) && event.locals.admin?.stage !== 'full') {
			const headers = new Headers({ Location: localizeHref('/admin/login'), 'Cache-Control': 'no-store' });
			// An OAuth authorization (Claude connecting to /mcp) resumes after the login. Set by
			// hand: event.cookies only reaches responses produced by resolve()
			if (pathname === '/admin/authorize' && event.request.method === 'GET') {
				const secure = event.url.protocol === 'https:' ? '; Secure' : '';
				const value = encodeURIComponent(`${pathname}${event.url.search}`);
				headers.append('Set-Cookie', `${OAUTH_NEXT_COOKIE}=${value}; Path=/; Max-Age=600; HttpOnly; SameSite=Lax${secure}`);
			}
			return new Response(null, { status: 303, headers });
		}

		const response = await resolve(event, {
			transformPageChunk: ({ html }) => html.replace('%paraglide.lang%', locale)
		});
		if (isAdmin(pathname)) response.headers.set('X-Robots-Tag', 'noindex, nofollow');
		// Admin pages and any page rendered for a signed-in owner must never be cached
		if (isAdmin(pathname) || event.locals.admin) response.headers.set('Cache-Control', 'no-store');
		return response;
	});
};
