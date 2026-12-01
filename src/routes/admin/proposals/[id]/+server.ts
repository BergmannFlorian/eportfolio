import { error, json } from '@sveltejs/kit';
import type { ProposalDecision } from '#lib/content/proposal.js';
import { clearContentCache } from '#lib/server/content/index.js';
import { EditError } from '#lib/server/edit/shared.js';
import { decide } from '#lib/server/mcp/proposals.js';
import type { RequestHandler } from './$types';

// Accepts or rejects one proposal: JSON { action, experienceId?, newSkills? }.
// Behind the admin session; JSON only, like /admin/content.
export const POST: RequestHandler = async ({ params, request }) => {
	const id = Number(params.id);
	if (!Number.isInteger(id) || id <= 0) error(400, 'Invalid id');
	if (!request.headers.get('content-type')?.startsWith('application/json')) error(415, 'JSON expected');
	let decision: ProposalDecision;
	try {
		decision = await request.json();
	} catch {
		error(400, 'Invalid JSON');
	}
	try {
		const projectId = await decide(id, decision);
		clearContentCache();
		return json({ ok: true, projectId });
	} catch (cause) {
		if (cause instanceof EditError) error(cause.status, cause.message);
		throw cause;
	}
};
