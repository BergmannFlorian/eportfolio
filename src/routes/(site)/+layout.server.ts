import { getLocale } from '#lib/paraglide/runtime.js';
import { getSiteContact } from '#lib/server/content/index.js';
import { pendingCount } from '#lib/server/mcp/proposals.js';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = async ({ locals }) => {
	const signedIn = locals.admin?.stage === 'full';
	return {
		contact: await getSiteContact(getLocale()),
		// Only a flag reaches the browser, never the session or the email
		signedIn,
		// Project proposals waiting for the owner (header button)
		pendingProposals: signedIn ? await pendingCount() : 0
	};
};
