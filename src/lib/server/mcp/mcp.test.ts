// MCP server, its OAuth authorization server and project proposals against the test database (db/test/fixtures.sql).
// Every test restores what it changes: other test files read the same fixtures.
import { createHash } from 'node:crypto';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { EditSections } from '#lib/content/edit.js';
import type { ProjectSheet } from '#lib/content/proposal.js';
import { clearContentCache, getPersonalProjects } from '#lib/server/content/index.js';
import { resetPool, writeQuery } from '#lib/server/db/index.js';
import { readSection, writeSection } from '#lib/server/edit/index.js';
import { EditError } from '#lib/server/edit/shared.js';
import { GET as getAuthorizationServer } from '../../../routes/.well-known/oauth-authorization-server/+server.js';
import { GET as getProtectedResource } from '../../../routes/.well-known/oauth-protected-resource/[...resource]/+server.js';
import { POST, GET } from '../../../routes/mcp/+server.js';
import { POST as register } from '../../../routes/oauth/register/+server.js';
import { POST as token } from '../../../routes/oauth/token/+server.js';
import { decide, listPending, parseSheet, propose, sheetOf } from './proposals.js';
import { handleMessage } from './server.js';
import {
	OAuthError,
	createCode,
	exchange,
	isAllowedRedirect,
	listConnectedClients,
	parseAuthorization,
	registerClient,
	revokeClient,
	verifyAccessToken
} from './oauth.js';

let side: EditSections['project'];
let skillIds: number[];
/** The owner who authorizes the clients */
let userId: number;

beforeAll(async () => {
	const result = (await writeQuery(
		"INSERT INTO admin_user (email, password_hash, totp_secret) VALUES ('owner@example.com', 'x', 'x')"
	)) as unknown as { insertId: number };
	userId = Number(result.insertId);
	side = await readSection('project', 3);
	skillIds = (await writeQuery<{ id: number }>('SELECT id FROM skill')).map((row) => Number(row.id));
});

afterEach(async () => {
	await writeQuery('DELETE FROM project_proposal');
	await writeQuery('DELETE FROM oauth_client'); // cascades to the codes and tokens
	await writeQuery('DELETE FROM project WHERE id > 4');
	await writeSection('project', side, 3);
	await writeQuery(`DELETE FROM skill WHERE id NOT IN (${skillIds.map(() => '?').join(', ')})`, skillIds);
	clearContentCache();
});

afterAll(async () => {
	await writeQuery('DELETE FROM admin_user WHERE id = ?', [userId]);
	await resetPool();
});

const sheet = (change: Partial<ProjectSheet> = {}): ProjectSheet => ({
	name: 'New tool',
	employer: null,
	featured: true,
	kind: 'script',
	url: 'https://tool.example.com',
	year: 2026,
	status: 'online',
	hosting: '',
	snippet: '$ tool',
	technologies: [
		{ name: 'TypeScript', version: '5' },
		{ name: 'Deno', version: '' }
	],
	description: [{ fr: 'Un outil.', en: 'A tool.' }],
	longDescription: { fr: '', en: '' },
	cvDescription: 'short',
	homeDescription: 'short',
	pageDescription: 'short',
	highlights: [{ fr: 'Rapide à lancer.', en: 'Quick to start.' }],
	...change
});

const CALLBACK = 'http://localhost:33418/callback';
const verifier = 'a'.repeat(43) + '-verifier';
const challenge = createHash('sha256').update(verifier).digest('base64url');

/** A registered client, its authorization request and a code for the owner */
async function authorized() {
	const client = await registerClient({ client_name: 'Claude Code (portfolio)', redirect_uris: [CALLBACK] });
	const params = new URLSearchParams({
		response_type: 'code',
		client_id: client.id,
		redirect_uri: CALLBACK,
		code_challenge: challenge,
		code_challenge_method: 'S256',
		state: 'xyz'
	});
	const request = await parseAuthorization(params);
	return { client, request, code: await createCode(request, userId) };
}

const grant = (fields: Record<string, string>) => exchange(new URLSearchParams(fields));

describe('OAuth', () => {
	it('only lets Claude callbacks register', async () => {
		for (const uri of [
			'https://claude.ai/api/mcp/auth_callback',
			'https://claude.com/x',
			'http://localhost:5000/cb',
			'http://127.0.0.1/cb'
		]) {
			expect(isAllowedRedirect(uri), uri).toBe(true);
		}
		for (const uri of [
			'https://claude.ai.evil.example.com/cb',
			'https://evil.example.com/cb',
			'http://claude.ai/cb',
			'https://user@claude.ai/cb',
			'javascript:alert(1)',
			'not a url'
		]) {
			expect(isAllowedRedirect(uri), uri).toBe(false);
		}
		await expect(registerClient({ redirect_uris: ['https://evil.example.com/cb'] })).rejects.toThrow(OAuthError);
		await expect(
			registerClient({ redirect_uris: [CALLBACK], token_endpoint_auth_method: 'client_secret_basic' })
		).rejects.toThrow(OAuthError);
		await expect(registerClient({})).rejects.toThrow(OAuthError);
	});

	it('requires PKCE S256 and the registered redirect URI', async () => {
		const client = await registerClient({ redirect_uris: [CALLBACK] });
		const base = {
			response_type: 'code',
			client_id: client.id,
			redirect_uri: CALLBACK,
			code_challenge: challenge,
			code_challenge_method: 'S256'
		};
		await expect(parseAuthorization(new URLSearchParams(base))).resolves.toMatchObject({ redirectUri: CALLBACK });
		for (const change of [
			{ client_id: 'f'.repeat(32) },
			{ redirect_uri: 'http://localhost:1/other' },
			{ code_challenge_method: 'plain' },
			{ code_challenge: '' },
			{ response_type: 'token' }
		]) {
			await expect(parseAuthorization(new URLSearchParams({ ...base, ...change })), JSON.stringify(change)).rejects.toThrow(
				OAuthError
			);
		}
	});

	it('exchanges a code once, for tokens that open the MCP server, then refreshes them by rotation', async () => {
		const { client, code } = await authorized();
		const fields = { grant_type: 'authorization_code', code, client_id: client.id, redirect_uri: CALLBACK, code_verifier: verifier };
		await expect(grant({ ...fields, code_verifier: 'b'.repeat(43) })).rejects.toThrow(/PKCE/);
		// The failed attempt used the code up
		await expect(grant(fields)).rejects.toThrow(/Unknown or used code/);

		const second = await authorized();
		const secondFields = { ...fields, code: second.code, client_id: second.client.id };
		const tokens = await grant(secondFields);
		expect(tokens).toMatchObject({ token_type: 'Bearer', expires_in: 3600, scope: 'mcp' });
		await expect(grant(secondFields)).rejects.toThrow(OAuthError);
		expect(await verifyAccessToken(tokens.access_token)).toEqual({
			clientId: second.client.id,
			clientName: 'Claude Code (portfolio)'
		});
		expect(await verifyAccessToken(tokens.refresh_token)).toBeNull();
		// Only hashes in the database
		expect(await writeQuery('SELECT * FROM oauth_token WHERE token_hash = ?', [tokens.access_token])).toEqual([]);

		const refresh = { grant_type: 'refresh_token', refresh_token: tokens.refresh_token, client_id: second.client.id };
		const refreshed = await grant(refresh);
		expect(refreshed.access_token).not.toBe(tokens.access_token);
		// Rotation: the old refresh token is gone
		await expect(grant(refresh)).rejects.toThrow(OAuthError);
		await expect(grant({ grant_type: 'password' })).rejects.toThrow(/authorization_code or refresh_token/);

		expect((await listConnectedClients()).map((entry) => entry.name)).toEqual(['Claude Code (portfolio)']);
		expect(await revokeClient(second.client.id)).toBe(true);
		expect(await verifyAccessToken(refreshed.access_token)).toBeNull();
		expect(await listConnectedClients()).toEqual([]);
	});
});

describe('sheets', () => {
	it('normalizes a sheet and refuses invalid ones', () => {
		const parsed = parseSheet({
			...sheet(),
			// Plain names (proposals stored before versions) and objects
			technologies: ['TypeScript', { name: 'typescript', version: '5' }, { name: ' Deno ', version: ' 2 ' }],
			featured: undefined
		});
		expect(parsed).toMatchObject({
			technologies: [
				{ name: 'TypeScript', version: '' },
				{ name: 'Deno', version: '2' }
			],
			featured: true,
			employer: null
		});
		for (const change of [
			{ name: '' },
			{ kind: 'game' },
			{ url: 'javascript:alert(1)' },
			{ description: [] },
			{ description: [{ fr: '', en: 'Only English' }] },
			{ cvDescription: 'medium' },
			{ technologies: Array.from({ length: 31 }, (_, i) => `T${i}`) },
			{ technologies: [{ name: 'Svelte', version: 'x'.repeat(31) }] }
		]) {
			expect(() => parseSheet({ ...sheet(), ...change }), JSON.stringify(change)).toThrow(EditError);
		}
	});

	it('describes an existing project as a sheet', async () => {
		expect((await sheetOf(1)).sheet).toMatchObject({
			name: 'Acme Shop',
			employer: 'Acme SA',
			technologies: [{ name: 'SvelteKit', version: '2' }],
			description: [{ fr: 'Développement', en: 'Development' }]
		});
		expect((await sheetOf(3)).experienceId).toBeNull();
	});
});

describe('proposals', () => {
	it('creates a new project once accepted, with its new technologies', async () => {
		const { id, action } = await propose({ project: null, sheet: sheet(), summary: 'Nouvel outil' }, null);
		expect(action).toBe('create');
		// Proposing again replaces the pending proposal
		const again = await propose({ project: null, sheet: sheet({ year: 2025 }), summary: '' }, null);
		expect(again.replaced).toBe(1);

		const { proposals, categories } = await listPending();
		expect(proposals).toHaveLength(1);
		expect(proposals[0]).toMatchObject({ projectId: null, current: null, newTechnologies: ['Deno'], sheet: { year: 2025 } });
		await expect(decide(id, { action: 'accept' })).rejects.toThrow(EditError);

		const projectId = await decide(again.id, { action: 'accept', experienceId: null, newSkills: { Deno: categories[0].id } });
		const created = (await readSection('project', projectId)).project;
		expect(created).toMatchObject({ name: 'New tool', year: 2025, featured: true, tasks: [{ fr: 'Un outil.', en: 'A tool.' }] });
		const [deno] = await writeQuery<{ category_id: number }>("SELECT category_id FROM skill WHERE name = 'Deno'");
		expect(Number(deno.category_id)).toBe(categories[0].id);
		expect(created.skillIds).toHaveLength(2);
		// TypeScript (id 1) keeps the version of the sheet
		expect(created.skillVersions).toEqual({ 1: '5' });
		expect(await listPending()).toMatchObject({ proposals: [] });
	});

	it('updates an existing project, showing what changes, and can be rejected', async () => {
		await expect(propose({ project: null, sheet: sheet({ name: 'Side Project' }), summary: '' }, null)).rejects.toThrow(
			/propose an update/
		);
		await expect(propose({ project: 'Missing', sheet: sheet(), summary: '' }, null)).rejects.toThrow(EditError);

		const current = (await sheetOf(3)).sheet;
		const proposed = { ...current, longDescription: { fr: 'Plus long.', en: 'Longer.' }, technologies: [...current.technologies, { name: 'Rust', version: '1' }] };
		const { id } = await propose({ project: 'side project', sheet: proposed, summary: 'Ajout' }, null);
		const [view] = (await listPending()).proposals;
		expect(view).toMatchObject({ projectId: 3, current: { name: 'Side Project' }, newTechnologies: ['Rust'] });

		// Rust left out: only the known technologies are linked
		await decide(id, { action: 'accept', experienceId: null, newSkills: { Rust: null } });
		clearContentCache();
		const [personal] = await getPersonalProjects('en');
		expect(personal.skills).toEqual(['TypeScript 5', 'SvelteKit']);
		const updated = (await readSection('project', 3)).project;
		expect(updated.longDescription).toEqual({ fr: 'Plus long.', en: 'Longer.' });
		// The unchanged highlight keeps its CV choice
		expect(updated.details).toEqual([{ text: { fr: 'Point clé', en: 'Highlight' }, onCv: true }]);
		expect(await writeQuery("SELECT id FROM skill WHERE name = 'Rust'")).toEqual([]);

		const rejected = await propose({ project: 'Side Project', sheet: sheet({ name: 'Side Project' }), summary: '' }, null);
		expect(await decide(rejected.id, { action: 'reject' })).toBeNull();
		expect((await readSection('project', 3)).project.name).toBe('Side Project');
	});
});

describe('MCP server', () => {
	const caller = { clientName: 'Claude Code (test)' };
	/** id null: a notification */
	const call = (method: string, params: unknown = {}, id: number | null = 1) =>
		handleMessage({ jsonrpc: '2.0', method, params, ...(id === null ? {} : { id }) }, caller);

	it('answers the protocol handshake and lists its tools', async () => {
		const init = await call('initialize', { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'test' } });
		expect(init).toMatchObject({
			result: { protocolVersion: '2025-03-26', capabilities: { tools: {} }, serverInfo: { name: 'bergmann-florian-portfolio' } }
		});
		expect(await call('notifications/initialized', {}, null)).toBeNull();
		const list = (await call('tools/list')) as { result: { tools: { name: string }[] } };
		expect(list.result.tools.map((tool) => tool.name)).toEqual([
			'list_projects',
			'get_project',
			'list_skills',
			'propose_project',
			'get_proposal'
		]);
		expect(await call('resources/list')).toMatchObject({ error: { code: -32601 } });
		expect(await handleMessage({ method: 'ping' }, caller)).toMatchObject({ error: { code: -32600 } });
	});

	it('runs the tools and reports invalid arguments to the model', async () => {
		const tool = async (name: string, args: unknown) =>
			(await call('tools/call', { name, arguments: args })) as {
				result: { structuredContent?: Record<string, unknown>; isError?: boolean; content: { text: string }[] };
			};
		expect((await tool('list_projects', {})).result.structuredContent?.projects).toHaveLength(4);
		expect((await tool('get_project', { name: 'Tiny App' })).result.structuredContent?.sheet).toMatchObject({ kind: 'app' });
		expect((await tool('get_project', { name: 'Nope' })).result).toMatchObject({ isError: true });

		const bad = await tool('propose_project', { sheet: { name: 'X' }, summary: '' });
		expect(bad.result.isError).toBe(true);
		expect(bad.result.content[0].text).toMatch(/description/);

		const ok = await tool('propose_project', { sheet: sheet(), summary: 'Nouveau' });
		const id = ok.result.structuredContent?.id as number;
		expect((await tool('get_proposal', { id })).result.structuredContent).toMatchObject({ status: 'pending' });
	});
});

describe('HTTP endpoints', () => {
	const event = (path: string, init: RequestInit = {}, params: Record<string, string> = {}) => {
		const url = new URL(path, 'http://localhost');
		return { url, request: new Request(url, init), params, getClientAddress: () => '127.0.0.1' } as never;
	};
	const post = (path: string, type: string, body: string) =>
		event(path, { method: 'POST', headers: { 'Content-Type': type }, body });
	const mcp = (body: unknown, headers: Record<string, string> = {}) =>
		POST(event('/mcp', { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body) }));
	const ping = { jsonrpc: '2.0', id: 1, method: 'ping' };
	const CLAUDE = 'https://claude.ai/api/mcp/auth_callback';

	it('point Claude to the authorization server', async () => {
		const unauthorized = await mcp(ping);
		expect(unauthorized.status).toBe(401);
		expect(unauthorized.headers.get('www-authenticate')).toBe(
			'Bearer realm="mcp", resource_metadata="http://localhost/.well-known/oauth-protected-resource/mcp"'
		);
		const resource = await getProtectedResource(event('/.well-known/oauth-protected-resource/mcp', {}, { resource: 'mcp' }));
		expect(await resource.json()).toMatchObject({ resource: 'http://localhost/mcp', authorization_servers: ['http://localhost'] });
		const server = await getAuthorizationServer(event('/.well-known/oauth-authorization-server'));
		expect(await server.json()).toMatchObject({
			issuer: 'http://localhost',
			authorization_endpoint: 'http://localhost/admin/authorize',
			token_endpoint: 'http://localhost/oauth/token',
			registration_endpoint: 'http://localhost/oauth/register',
			code_challenge_methods_supported: ['S256']
		});
	});

	it('register a client, exchange a code for tokens, then answer MCP requests', async () => {
		const refused = await register(
			post('/oauth/register', 'application/json', JSON.stringify({ redirect_uris: ['https://claude.ai.evil.example.com/cb'] }))
		);
		expect(refused.status).toBe(400);
		expect(await refused.json()).toMatchObject({ error: 'invalid_redirect_uri' });

		const registered = await register(
			post(
				'/oauth/register',
				'application/json',
				JSON.stringify({ client_name: 'Claude', redirect_uris: [CLAUDE], token_endpoint_auth_method: 'none' })
			)
		);
		expect(registered.status).toBe(201);
		const client = await registered.json();
		expect(client).toMatchObject({ client_name: 'Claude', token_endpoint_auth_method: 'none' });

		const request = await parseAuthorization(
			new URLSearchParams({
				response_type: 'code',
				client_id: client.client_id,
				redirect_uri: CLAUDE,
				code_challenge: challenge,
				code_challenge_method: 'S256'
			})
		);
		const code = await createCode(request, userId);
		const form = new URLSearchParams({
			grant_type: 'authorization_code',
			code,
			client_id: client.client_id,
			redirect_uri: CLAUDE,
			code_verifier: verifier
		});
		expect((await token(post('/oauth/token', 'application/json', '{}'))).status).toBe(400);
		const issued = await token(post('/oauth/token', 'application/x-www-form-urlencoded', form.toString()));
		expect(issued.status).toBe(200);
		expect(issued.headers.get('cache-control')).toBe('no-store');
		const { access_token } = await issued.json();
		const auth = { Authorization: `Bearer ${access_token}` };

		const response = await mcp(ping, auth);
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ jsonrpc: '2.0', id: 1, result: {} });
		expect((await mcp({ jsonrpc: '2.0', method: 'notifications/initialized' }, auth)).status).toBe(202);
		expect((await mcp(ping, { ...auth, Origin: 'https://evil.example' })).status).toBe(403);
		expect((await mcp([ping], auth)).status).toBe(400);
		expect((await mcp(ping, { Authorization: 'Bearer wrong' })).headers.get('www-authenticate')).toMatch(/invalid_token/);
		expect((await GET({} as Parameters<typeof GET>[0])).status).toBe(405);
	});
});
