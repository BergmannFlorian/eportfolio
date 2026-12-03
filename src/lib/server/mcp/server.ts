/**
 * MCP server of the site (Model Context Protocol, JSON-RPC 2.0 over Streamable HTTP,
 * stateless, JSON responses only). Claude Code chats opened in other project folders use
 * it to read the portfolio projects and propose new or updated project sheets; nothing
 * is published until the owner accepts the proposal on the site.
 * Protected by OAuth 2.1 (./oauth.ts). Hand-written: the production server has no
 * node_modules (see vite.config.ts).
 */

import { EDIT_LIMITS as MAX, PROJECT_KINDS, PROJECT_STATUSES } from '#lib/content/edit.js';
import { EditError, integer, record, text } from '#lib/server/edit/shared.js';
import { listProjects, listSkillNames, projectIdByName, proposalStatus, propose, sheetOf } from './proposals.js';

export const SERVER_INFO = { name: 'bergmann-florian-portfolio', version: '1.0.0' };
const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

/** The authenticated OAuth client */
export interface McpCaller {
	clientName: string;
}

type JsonRpcId = string | number;
type JsonRpcResponse =
	| { jsonrpc: '2.0'; id: JsonRpcId | null; result: unknown }
	| { jsonrpc: '2.0'; id: JsonRpcId | null; error: { code: number; message: string } };

/** Writing rules, sent once to the client (initialize) */
const INSTRUCTIONS = `Portfolio of Florian Bergmann (https://bergmann-florian.ch).
Use these tools to add the project of the current folder (or the one the owner describes) to the portfolio, or to update it.
Nothing is published directly: propose_project creates a proposal the owner accepts or rejects on the site.

Workflow:
1. Analyse the project (code, README, configuration, git history if needed), or ask the owner when there is no folder (claude.ai).
2. Call list_projects: if the project is already there, call get_project and start from its sheet (update); otherwise write a new sheet.
3. Call list_skills and reuse the exact names of the catalog for the technologies.
4. Call propose_project with the full sheet and a short summary of what changed and why.
5. Talk to the owner in French. If something cannot be inferred from the project, ask before proposing. Never invent anything.

Where a sheet is shown:
- Projects page of the site: name, type, the description chosen by pageDescription (short or long), technologies, a link when url is set, and "More info" with the highlights, snippet, year, status and hosting.
- Home page: only when featured is true, with the description chosen by homeDescription (short or long).
- Printable CV, "Personal projects" page: type, name, the description chosen by cvDescription (short or long), technologies and link.
- CV skills: every technology appears in the CV skills table.
- Public JSON API, used by the owner's mobile app.

Writing rules:
- description (short): usually one paragraph, 1 to 2 sentences, 250 characters at most per language. What the project does and for whom; when relevant, the owner's role (e.g. "I designed the mockup, the code was developed with the help of AI"). No list of technologies.
- longDescription: optional, only when the project deserves more. 3 to 6 sentences, 900 characters at most per language, in prose. It replaces the short one where used, so it must stand on its own. Do not repeat the highlights one by one.
- highlights: 3 to 6 items, one sentence each, about concrete features or technical choices that can be checked in the code. No superlatives nor marketing phrases.
- French and English say the same thing. French has its accents and correct spelling ("1re", "2e", not "1ère", "2ème"); English is natural, not a word-for-word translation.
- technologies: only the main ones, 3 to 7, ordered languages, then frameworks and libraries, then tools. name: the catalog name (list_skills), never with a version; otherwise the official name ("Node.js", "Vue.js", "WebSockets"). version: the major version used by this project ("7" for Symfony 7, "5" for Svelte 5) when written in the project (package.json, composer.json, lock files…), else ''. The project shows "Symfony 7", the CV skills table "Symfony".
- featured, cvDescription, homeDescription and pageDescription are the owner's choices: for an update, copy them from get_project; for a new project, use featured: true and "short" for the three descriptions.
- Privacy: no credentials, keys, addresses nor names of people; no link to a private repository; no GitHub repository URL unless the owner asks for it.`;

const localized = {
	type: 'object',
	properties: { fr: { type: 'string' }, en: { type: 'string' } },
	required: ['fr'],
	additionalProperties: false
};

/** JSON Schema of a sheet, as returned by get_project and expected by propose_project */
const SHEET_SCHEMA = {
	type: 'object',
	properties: {
		name: { type: 'string', maxLength: MAX.projectName, description: 'Public name, not translated' },
		employer: {
			type: ['string', 'null'],
			description: 'Organization the project was made for, null for a personal project'
		},
		featured: { type: 'boolean', description: 'Shown on the home page (owner choice)' },
		kind: { type: 'string', enum: ['', ...PROJECT_KINDS] },
		url: { type: 'string', description: "Public URL (live site, store page…), '' if none. No private repository." },
		year: { type: ['integer', 'null'], description: 'Year of the last significant work' },
		status: { type: 'string', enum: ['', ...PROJECT_STATUSES] },
		hosting: { type: 'string', description: "Where it runs: 'Infomaniak', 'GitHub Pages'…, '' if not hosted" },
		snippet: { type: 'string', description: "One-line usage example for scripts and apps, else ''" },
		technologies: {
			type: 'array',
			maxItems: 30,
			items: {
				type: 'object',
				properties: {
					name: { type: 'string', maxLength: MAX.skillName, description: 'Catalog name (list_skills), without version' },
					version: {
						type: 'string',
						maxLength: MAX.skillVersion,
						description: "Version used by this project ('7', '3.4'), '' when not certain"
					}
				},
				required: ['name'],
				additionalProperties: false
			}
		},
		description: {
			type: 'array',
			items: localized,
			minItems: 1,
			description: 'Short description, one item per paragraph (usually one)'
		},
		longDescription: { ...localized, description: 'Optional long description; fr may be empty' },
		cvDescription: { type: 'string', enum: ['short', 'long'], description: 'Description on the CV (owner choice)' },
		homeDescription: { type: 'string', enum: ['short', 'long'], description: 'Description on the home page (owner choice)' },
		pageDescription: { type: 'string', enum: ['short', 'long'], description: 'Description on the projects page (owner choice)' },
		highlights: { type: 'array', items: localized, maxItems: 30 }
	},
	required: ['name', 'kind', 'technologies', 'description'],
	additionalProperties: false
};

const TOOLS = [
	{
		name: 'list_projects',
		title: 'List portfolio projects',
		description: 'Every project of the portfolio, in display order: name, personal or client (employer), kind, year, status.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: true }
	},
	{
		name: 'get_project',
		title: 'Get a project sheet',
		description: 'The current sheet of a project, in the format propose_project expects. Start from it to update a project.',
		inputSchema: {
			type: 'object',
			properties: { name: { type: 'string', description: 'Exact project name, from list_projects' } },
			required: ['name'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true }
	},
	{
		name: 'list_skills',
		title: 'List skill names',
		description: 'The skill catalog by category. Reuse these exact names for the technologies of a sheet.',
		inputSchema: { type: 'object', properties: {}, additionalProperties: false },
		annotations: { readOnlyHint: true }
	},
	{
		name: 'propose_project',
		title: 'Propose a project sheet',
		description:
			'Proposes a new project (omit `project`) or an update of an existing one (`project`: its current name). ' +
			'Send the full sheet: it replaces the project when accepted. The owner accepts or rejects it on the site; ' +
			'a new proposal for the same project replaces the pending one. Follow the writing rules of the server instructions.',
		inputSchema: {
			type: 'object',
			properties: {
				project: { type: 'string', description: 'Current name of the project to update; omit for a new project' },
				sheet: SHEET_SCHEMA,
				summary: {
					type: 'string',
					maxLength: 2000,
					description: 'For the owner, in French: what changed and why (or what the new project is)'
				}
			},
			required: ['sheet', 'summary'],
			additionalProperties: false
		}
	},
	{
		name: 'get_proposal',
		title: 'Get a proposal status',
		description: 'Whether a proposal is still pending, accepted or rejected.',
		inputSchema: {
			type: 'object',
			properties: { id: { type: 'integer' } },
			required: ['id'],
			additionalProperties: false
		},
		annotations: { readOnlyHint: true }
	}
];

async function callTool(name: string, args: Record<string, unknown>, caller: McpCaller): Promise<unknown> {
	switch (name) {
		case 'list_projects':
			return { projects: await listProjects() };
		case 'get_project': {
			const projectName = text(args.name, MAX.projectName, 'name', true);
			const id = await projectIdByName(projectName);
			if (id === null) throw new EditError(`No project named "${projectName}": call list_projects`);
			return { sheet: (await sheetOf(id)).sheet };
		}
		case 'list_skills':
			return { categories: await listSkillNames() };
		case 'propose_project': {
			const project = args.project === undefined || args.project === null ? null : text(args.project, MAX.projectName, 'project', true);
			const result = await propose({ project, sheet: args.sheet, summary: args.summary }, caller.clientName);
			return {
				...result,
				message:
					'Proposal saved. The owner will review it on the site; it is published only once accepted.' +
					(result.replaced > 0 ? ' It replaces the previous pending proposal for this project.' : '')
			};
		}
		case 'get_proposal':
			return proposalStatus(integer(args.id, 'id', 1, 2 ** 32 - 1));
		default:
			throw new RpcError(-32602, `Unknown tool: ${name}`);
	}
}

class RpcError extends Error {
	constructor(
		readonly code: number,
		message: string
	) {
		super(message);
	}
}

/**
 * Handles one JSON-RPC message. Returns the response, or null for a notification
 * (answered with 202 Accepted).
 */
export async function handleMessage(message: unknown, caller: McpCaller): Promise<JsonRpcResponse | null> {
	const request = message && typeof message === 'object' && !Array.isArray(message) ? (message as Record<string, unknown>) : null;
	const id = request && (typeof request.id === 'string' || typeof request.id === 'number') ? request.id : null;
	if (!request || request.jsonrpc !== '2.0' || typeof request.method !== 'string') {
		return { jsonrpc: '2.0', id, error: { code: -32600, message: 'Invalid request' } };
	}
	// Notifications (no id) need no answer: notifications/initialized, notifications/cancelled…
	if (!('id' in request)) return null;

	const params = request.params && typeof request.params === 'object' ? (request.params as Record<string, unknown>) : {};
	try {
		switch (request.method) {
			case 'initialize': {
				const asked = typeof params.protocolVersion === 'string' ? params.protocolVersion : '';
				return {
					jsonrpc: '2.0',
					id,
					result: {
						protocolVersion: PROTOCOL_VERSIONS.includes(asked) ? asked : PROTOCOL_VERSIONS[0],
						capabilities: { tools: { listChanged: false } },
						serverInfo: SERVER_INFO,
						instructions: INSTRUCTIONS
					}
				};
			}
			case 'ping':
				return { jsonrpc: '2.0', id, result: {} };
			case 'tools/list':
				return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
			case 'tools/call': {
				if (typeof params.name !== 'string') throw new RpcError(-32602, 'Missing tool name');
				const args = params.arguments === undefined ? {} : record(params.arguments, 'arguments');
				try {
					const output = await callTool(params.name, args, caller);
					return {
						jsonrpc: '2.0',
						id,
						result: { content: [{ type: 'text', text: JSON.stringify(output, null, 2) }], structuredContent: output }
					};
				} catch (cause) {
					// Invalid arguments are reported to the model, which can fix them and retry
					if (cause instanceof EditError) {
						return { jsonrpc: '2.0', id, result: { content: [{ type: 'text', text: cause.message }], isError: true } };
					}
					throw cause;
				}
			}
			default:
				throw new RpcError(-32601, `Method not found: ${request.method}`);
		}
	} catch (cause) {
		if (cause instanceof RpcError) return { jsonrpc: '2.0', id, error: { code: cause.code, message: cause.message } };
		if (cause instanceof EditError) return { jsonrpc: '2.0', id, error: { code: -32602, message: cause.message } };
		throw cause;
	}
}
