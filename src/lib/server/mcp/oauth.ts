/**
 * OAuth 2.1 authorization server of the MCP endpoint, for a single user: the owner.
 * - Dynamic Client Registration (RFC 7591): public clients (no secret), whose redirect
 *   URIs must be Claude callbacks (claude.ai / claude.com, or localhost for Claude Code).
 * - Authorization code with PKCE S256 only; the owner signs in (password + TOTP) and
 *   authorizes on /admin/authorize.
 * - Opaque tokens: access (1 hour), refresh (30 days, rotated on use). Codes and tokens
 *   are random; only their SHA-256 is stored, like the admin sessions.
 */

import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { writeQuery, writeTransaction } from '#lib/server/db/index.js';

export const ACCESS_SECONDS = 60 * 60;
export const REFRESH_SECONDS = 30 * 24 * 60 * 60;
const CODE_SECONDS = 10 * 60;
export const SCOPE = 'mcp';

/** Pending authorization (/admin/authorize?…) to resume once the owner has signed in */
export const OAUTH_NEXT_COOKIE = 'oauth_next';

/** The saved authorization path, only when it is one (no open redirect) */
export function resumePath(value: string | undefined): string | null {
	return value && value.startsWith('/admin/authorize?') ? value : null;
}

const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const random = (bytes = 32) => randomBytes(bytes).toString('base64url');

/** OAuth error, answered as { error, error_description } */
export class OAuthError extends Error {
	constructor(
		readonly error: string,
		readonly description: string,
		readonly status = 400
	) {
		super(description);
	}
}

// ─── Clients ─────────────────────────────────────────────────────────────────

/**
 * Claude callbacks only: https on claude.ai or claude.com (exact host, so
 * claude.ai.evil.com is refused), or http on the loopback (Claude Code, any port).
 */
export function isAllowedRedirect(uri: string): boolean {
	let url: URL;
	try {
		url = new URL(uri);
	} catch {
		return false;
	}
	if (url.username || url.password || url.hash) return false;
	if (url.protocol === 'https:') return url.hostname === 'claude.ai' || url.hostname === 'claude.com';
	if (url.protocol === 'http:') return url.hostname === 'localhost' || url.hostname === '127.0.0.1';
	return false;
}

export interface OAuthClient {
	id: string;
	name: string;
	redirectUris: string[];
}

export async function registerClient(body: unknown): Promise<OAuthClient & { issuedAt: number }> {
	const input = body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null;
	if (!input) throw new OAuthError('invalid_client_metadata', 'JSON object expected');
	const uris = input.redirect_uris;
	if (!Array.isArray(uris) || uris.length === 0 || uris.length > 10) {
		throw new OAuthError('invalid_redirect_uri', 'redirect_uris: 1 to 10 URIs');
	}
	for (const uri of uris) {
		if (typeof uri !== 'string' || uri.length > 500 || !isAllowedRedirect(uri)) {
			throw new OAuthError('invalid_redirect_uri', `Redirect URI not allowed: ${String(uri).slice(0, 100)}`);
		}
	}
	const method = input.token_endpoint_auth_method ?? 'none';
	if (method !== 'none') throw new OAuthError('invalid_client_metadata', 'Public clients only (token_endpoint_auth_method: none)');
	const grants = input.grant_types ?? ['authorization_code', 'refresh_token'];
	if (!Array.isArray(grants) || grants.some((grant) => grant !== 'authorization_code' && grant !== 'refresh_token')) {
		throw new OAuthError('invalid_client_metadata', 'grant_types: authorization_code and refresh_token only');
	}
	const name = typeof input.client_name === 'string' && input.client_name.trim() ? input.client_name.trim().slice(0, 100) : 'Claude';

	// Clients registered but never authorized for a day are dropped
	await writeQuery(
		`DELETE FROM oauth_client WHERE created_at < NOW() - INTERVAL 1 DAY
		AND id NOT IN (SELECT client_id FROM oauth_token)`
	);
	const id = randomBytes(16).toString('hex');
	await writeQuery('INSERT INTO oauth_client (id, name, redirect_uris) VALUES (?, ?, ?)', [id, name, JSON.stringify(uris)]);
	return { id, name, redirectUris: uris as string[], issuedAt: Math.floor(Date.now() / 1000) };
}

export async function getClient(id: string): Promise<OAuthClient | null> {
	if (!/^[0-9a-f]{32}$/.test(id)) return null;
	const [row] = await writeQuery<{ id: string; name: string; redirect_uris: string }>(
		'SELECT id, name, redirect_uris FROM oauth_client WHERE id = ?',
		[id]
	);
	return row ? { id: row.id, name: row.name, redirectUris: JSON.parse(row.redirect_uris) } : null;
}

/** Clients the owner authorized (with a valid token), for the "Connected apps" list */
export async function listConnectedClients() {
	const rows = await writeQuery<{ id: string; name: string; created_at: string; last_used_at: string | null }>(
		`SELECT c.id, c.name, DATE_FORMAT(c.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at,
			DATE_FORMAT(c.last_used_at, '%Y-%m-%dT%H:%i:%s') AS last_used_at
		FROM oauth_client c
		WHERE EXISTS (SELECT 1 FROM oauth_token t WHERE t.client_id = c.id AND t.expires_at > NOW())
		ORDER BY COALESCE(c.last_used_at, c.created_at) DESC`
	);
	return rows.map((row) => ({ id: row.id, name: row.name, createdAt: row.created_at, lastUsedAt: row.last_used_at }));
}

/** Disconnects a client: its tokens and codes go with it. false when unknown */
export async function revokeClient(id: string): Promise<boolean> {
	const result = (await writeQuery('DELETE FROM oauth_client WHERE id = ?', [id])) as unknown as { affectedRows: number };
	return Number(result.affectedRows) > 0;
}

// ─── Authorization codes ─────────────────────────────────────────────────────

export interface AuthorizationRequest {
	client: OAuthClient;
	redirectUri: string;
	codeChallenge: string;
	state: string | null;
}

/**
 * Checks the query of /admin/authorize. Errors about the client or the redirect URI are
 * shown to the user (never redirected to an unverified URI); the caller redirects the others.
 */
export async function parseAuthorization(params: URLSearchParams): Promise<AuthorizationRequest> {
	const client = await getClient(params.get('client_id') ?? '');
	if (!client) throw new OAuthError('invalid_client', 'Unknown client');
	const redirectUri = params.get('redirect_uri') ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : '');
	if (!client.redirectUris.includes(redirectUri)) throw new OAuthError('invalid_request', 'Unregistered redirect URI');
	if (params.get('response_type') !== 'code') throw new OAuthError('unsupported_response_type', 'response_type: code');
	const codeChallenge = params.get('code_challenge') ?? '';
	if (params.get('code_challenge_method') !== 'S256' || !/^[\w-]{43,128}$/.test(codeChallenge)) {
		throw new OAuthError('invalid_request', 'PKCE with S256 is required');
	}
	return { client, redirectUri, codeChallenge, state: params.get('state') };
}

export async function createCode(request: AuthorizationRequest, userId: number): Promise<string> {
	const code = random();
	await writeQuery('DELETE FROM oauth_code WHERE expires_at < NOW()');
	await writeQuery(
		`INSERT INTO oauth_code (code_hash, client_id, user_id, redirect_uri, code_challenge, expires_at)
		VALUES (?, ?, ?, ?, ?, NOW() + INTERVAL ? SECOND)`,
		[digest(code), request.client.id, userId, request.redirectUri, request.codeChallenge, CODE_SECONDS]
	);
	return code;
}

/** Redirect URI with the result of the authorization (code or error) */
export function callback(request: AuthorizationRequest, params: Record<string, string>, issuer: string): string {
	const url = new URL(request.redirectUri);
	for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
	if (request.state !== null) url.searchParams.set('state', request.state);
	url.searchParams.set('iss', issuer);
	return url.href;
}

// ─── Tokens ──────────────────────────────────────────────────────────────────

export interface TokenResponse {
	access_token: string;
	token_type: 'Bearer';
	expires_in: number;
	refresh_token: string;
	scope: string;
}

const sameText = (a: string, b: string) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

/** /oauth/token, form parameters: authorization_code or refresh_token grant */
export async function exchange(form: URLSearchParams): Promise<TokenResponse> {
	const clientId = form.get('client_id') ?? '';
	const grant = form.get('grant_type');
	let userId: number;
	if (grant === 'authorization_code') {
		// Read and delete in one statement: a code is used once, even when the checks below
		// fail, and two concurrent exchanges cannot both get it
		const [code] = await writeQuery<{
			client_id: string;
			user_id: number;
			redirect_uri: string;
			code_challenge: string;
			valid: number;
		}>(
			`DELETE FROM oauth_code WHERE code_hash = ?
			RETURNING client_id, user_id, redirect_uri, code_challenge, expires_at > NOW() AS valid`,
			[digest(form.get('code') ?? '')]
		);
		if (!code) throw new OAuthError('invalid_grant', 'Unknown or used code');
		if (!Number(code.valid)) throw new OAuthError('invalid_grant', 'Expired code');
		if (code.client_id !== clientId) throw new OAuthError('invalid_grant', 'Code issued to another client');
		if (code.redirect_uri !== (form.get('redirect_uri') ?? '')) throw new OAuthError('invalid_grant', 'redirect_uri mismatch');
		const verifier = form.get('code_verifier') ?? '';
		if (!/^[\w.~-]{43,128}$/.test(verifier)) throw new OAuthError('invalid_grant', 'Invalid code_verifier');
		const challenge = createHash('sha256').update(verifier).digest('base64url');
		if (!sameText(challenge, code.code_challenge)) throw new OAuthError('invalid_grant', 'PKCE verification failed');
		userId = Number(code.user_id);
	} else if (grant === 'refresh_token') {
		// Rotation: the refresh token is consumed by the same statement that checks it
		const [token] = await writeQuery<{ user_id: number }>(
			`DELETE FROM oauth_token WHERE token_hash = ? AND kind = 'refresh' AND client_id = ? AND expires_at > NOW()
			RETURNING user_id`,
			[digest(form.get('refresh_token') ?? ''), clientId]
		);
		if (!token) throw new OAuthError('invalid_grant', 'Unknown, expired or foreign refresh token');
		userId = Number(token.user_id);
	} else {
		throw new OAuthError('unsupported_grant_type', 'authorization_code or refresh_token');
	}

	return writeTransaction(async (tx) => {
		await tx.query('DELETE FROM oauth_token WHERE expires_at < NOW()');
		const access = random();
		const refresh = random();
		for (const [token, kind, seconds] of [
			[access, 'access', ACCESS_SECONDS],
			[refresh, 'refresh', REFRESH_SECONDS]
		] as const) {
			await tx.query(
				`INSERT INTO oauth_token (token_hash, kind, client_id, user_id, expires_at)
				VALUES (?, ?, ?, ?, NOW() + INTERVAL ? SECOND)`,
				[digest(token), kind, clientId, userId, seconds]
			);
		}
		return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_SECONDS, refresh_token: refresh, scope: SCOPE };
	});
}

/** The client of a valid access token, or null. Records the client's last use. */
export async function verifyAccessToken(token: string): Promise<{ clientId: string; clientName: string } | null> {
	if (!token || token.length > 200) return null;
	const [row] = await writeQuery<{ client_id: string; name: string }>(
		`SELECT t.client_id, c.name FROM oauth_token t JOIN oauth_client c ON c.id = t.client_id
		WHERE t.token_hash = ? AND t.kind = 'access' AND t.expires_at > NOW()`,
		[digest(token)]
	);
	if (!row) return null;
	await writeQuery('UPDATE oauth_client SET last_used_at = NOW() WHERE id = ?', [row.client_id]);
	return { clientId: row.client_id, clientName: row.name };
}

// ─── Rate limit ──────────────────────────────────────────────────────────────

const hits = new Map<string, number[]>();

/** At most `limit` calls per minute and key (registration, token endpoint), in memory */
export function rateLimited(key: string, limit = 10): boolean {
	const now = Date.now();
	const recent = (hits.get(key) ?? []).filter((time) => now - time < 60_000);
	recent.push(now);
	hits.set(key, recent);
	if (hits.size > 1000) for (const [k, times] of hits) if (times.every((time) => now - time >= 60_000)) hits.delete(k);
	return recent.length > limit;
}
