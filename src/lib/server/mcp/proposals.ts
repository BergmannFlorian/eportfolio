/**
 * Project proposals: sheets sent through the MCP server (/mcp) and decided by the owner
 * on the site. Accepting one writes the project exactly like the project editor
 * (saveProject), creating the new technologies in the chosen categories first.
 */

import { EDIT_LIMITS as MAX, PROJECT_KINDS, PROJECT_STATUSES, type ProjectEdit } from '#lib/content/edit.js';
import type { DescriptionChoice, ProjectSheet, ProposalDecision, ProposalList, ProposalView, SheetTechnology } from '#lib/content/proposal.js';
import { baseLocale } from '#lib/paraglide/runtime.js';
import { writeQuery, writeTransaction, type Transaction } from '#lib/server/db/index.js';
import { readProject, saveProject } from '#lib/server/edit/projects.js';
import { EditError, bool, emptyLocalized, httpUrl, integer, list, localizedText, record, text } from '#lib/server/edit/shared.js';

const MAX_TECHNOLOGIES = 30;
const MAX_SUMMARY = 2000;

// ─── Sheets ──────────────────────────────────────────────────────────────────

/** Checks and normalizes a sheet (from the MCP tool or the database); throws EditError. */
export function parseSheet(value: unknown): ProjectSheet {
	const input = record(value, 'sheet');
	const kind = input.kind ?? '';
	if (kind !== '' && !PROJECT_KINDS.includes(kind as (typeof PROJECT_KINDS)[number])) {
		throw new EditError(`kind: one of ${PROJECT_KINDS.join(', ')} or ''`);
	}
	const status = input.status ?? '';
	if (status !== '' && !PROJECT_STATUSES.includes(status as (typeof PROJECT_STATUSES)[number])) {
		throw new EditError(`status: one of ${PROJECT_STATUSES.join(', ')} or ''`);
	}
	const choice = (key: 'cvDescription' | 'homeDescription' | 'pageDescription'): DescriptionChoice => {
		const value = input[key] ?? 'short';
		if (value !== 'short' && value !== 'long') throw new EditError(`${key}: 'short' or 'long'`);
		return value;
	};
	const employer = input.employer === null || input.employer === undefined ? '' : text(input.employer, MAX.organizationName, 'employer');

	// Same names as the catalog whatever the case: keep the first spelling of each.
	// A plain name is accepted too (proposals stored before versions)
	const seen = new Set<string>();
	const technologies = list(input.technologies ?? [], 'technologies', MAX_TECHNOLOGIES)
		.map((entry, i): SheetTechnology => {
			const what = `technologies[${i}]`;
			if (typeof entry === 'string') return { name: text(entry, MAX.skillName, what, true), version: '' };
			const technology = record(entry, what);
			return {
				name: text(technology.name, MAX.skillName, `${what}.name`, true),
				version: text(technology.version ?? '', MAX.skillVersion, `${what}.version`)
			};
		})
		.filter(({ name }) => !seen.has(name.toLowerCase()) && seen.add(name.toLowerCase()));

	const paragraphs = (what: 'description' | 'highlights', required: boolean) => {
		const items = list(input[what] ?? [], what).map((entry, i) =>
			localizedText(entry, MAX.projectText, `${what}[${i}]`)
		);
		if (required && items.length === 0) throw new EditError(`${what}: at least one paragraph`);
		return items;
	};

	return {
		name: text(input.name, MAX.projectName, 'name', true),
		employer: employer || null,
		featured: bool(input.featured ?? true, 'featured'),
		kind: kind as ProjectSheet['kind'],
		url: httpUrl(input.url, MAX.projectUrl, 'url'),
		year: input.year === null || input.year === undefined ? null : integer(input.year, 'year', 1970, 2100),
		status: status as ProjectSheet['status'],
		hosting: text(input.hosting ?? '', MAX.hosting, 'hosting'),
		snippet: text(input.snippet ?? '', MAX.snippet, 'snippet'),
		technologies,
		description: paragraphs('description', true),
		longDescription: localizedText(input.longDescription ?? {}, MAX.longDescription, 'longDescription', false),
		cvDescription: choice('cvDescription'),
		homeDescription: choice('homeDescription'),
		pageDescription: choice('pageDescription'),
		highlights: paragraphs('highlights', false)
	};
}

/** The project as a sheet, to compare with a proposal or to update it */
export async function sheetOf(id: number): Promise<{ sheet: ProjectSheet; experienceId: number | null }> {
	const project = await readProject(id);
	const [skills, [employer]] = await Promise.all([
		project.skillIds.length > 0
			? writeQuery<{ id: number; name: string }>(
					`SELECT s.id, s.name FROM skill s JOIN skill_category c ON c.id = s.category_id
					WHERE s.id IN (${project.skillIds.map(() => '?').join(', ')})
					ORDER BY c.position, c.id, s.position, s.id`,
					project.skillIds
				)
			: Promise.resolve([]),
		project.experienceId === null
			? Promise.resolve([])
			: writeQuery<{ name: string | null }>(
					`SELECT o.name FROM experience e LEFT JOIN organization o ON o.id = e.organization_id WHERE e.id = ?`,
					[project.experienceId]
				)
	]);
	return {
		experienceId: project.experienceId,
		sheet: {
			name: project.name,
			employer: employer?.name ?? null,
			featured: project.featured,
			kind: project.kind,
			url: project.url,
			year: project.year,
			status: project.status,
			hosting: project.hosting,
			snippet: project.snippet,
			technologies: skills.map((skill) => ({ name: skill.name, version: project.skillVersions[Number(skill.id)] ?? '' })),
			description: project.tasks,
			longDescription: project.longDescription,
			cvDescription: project.cvLongDescription ? 'long' : 'short',
			homeDescription: project.homeLongDescription ? 'long' : 'short',
			pageDescription: project.pageLongDescription ? 'long' : 'short',
			highlights: project.details.map((detail) => detail.text)
		}
	};
}

/** Every project, for the MCP `list_projects` tool */
export async function listProjects() {
	const rows = await writeQuery<{
		name: string;
		kind: string | null;
		year: number | null;
		status: string | null;
		employer: string | null;
		personal: number;
	}>(
		`SELECT p.name, p.kind, p.year, p.status, o.name AS employer, p.experience_id IS NULL AS personal
		FROM project p
		LEFT JOIN experience e ON e.id = p.experience_id
		LEFT JOIN organization o ON o.id = e.organization_id
		ORDER BY p.position, p.id`
	);
	return rows.map((row) => ({
		name: row.name,
		personal: Number(row.personal) === 1,
		employer: row.employer,
		kind: row.kind,
		year: row.year,
		status: row.status
	}));
}

/** Skill catalog by category, for the MCP `list_skills` tool (names to reuse) */
export async function listSkillNames() {
	const rows = await writeQuery<{ category: string; name: string }>(
		`SELECT COALESCE(t.name, c.code) AS category, s.name
		FROM skill s
		JOIN skill_category c ON c.id = s.category_id
		LEFT JOIN skill_category_i18n t ON t.skill_category_id = c.id AND t.locale = ?
		ORDER BY c.position, c.id, s.position, s.id`,
		[baseLocale]
	);
	const categories = new Map<string, string[]>();
	for (const row of rows) categories.set(row.category, [...(categories.get(row.category) ?? []), row.name]);
	return [...categories].map(([category, skills]) => ({ category, skills }));
}

/** Project id by its exact name (case does not matter) */
export async function projectIdByName(name: string): Promise<number | null> {
	const rows = await writeQuery<{ id: number }>('SELECT id FROM project WHERE name = ?', [name.trim()]);
	if (rows.length > 1) throw new EditError(`Several projects are named "${name}"`);
	return rows[0] ? Number(rows[0].id) : null;
}

// ─── Proposals ───────────────────────────────────────────────────────────────

/**
 * Stores a proposal for a new project (`project` null) or for the project named `project`.
 * A pending proposal for the same project (or the same new name) is replaced.
 */
export async function propose(
	input: { project: string | null; sheet: unknown; summary: unknown },
	/** Name of the OAuth client that proposes it */
	source: string | null
): Promise<{ id: number; action: 'create' | 'update'; replaced: number }> {
	const sheet = parseSheet(input.sheet);
	const summary = text(input.summary ?? '', MAX_SUMMARY, 'summary');
	let projectId: number | null = null;
	if (input.project) {
		projectId = await projectIdByName(input.project);
		if (projectId === null) throw new EditError(`No project named "${input.project}": call list_projects`);
	} else if ((await projectIdByName(sheet.name)) !== null) {
		throw new EditError(`A project named "${sheet.name}" exists: propose an update (project: "${sheet.name}")`);
	}
	return writeTransaction(async (tx) => {
		const replaced = (await tx.query(
			projectId === null
				? `DELETE FROM project_proposal WHERE status = 'pending' AND project_id IS NULL
					AND JSON_VALUE(sheet, '$.name') = ?`
				: `DELETE FROM project_proposal WHERE status = 'pending' AND project_id = ?`,
			[projectId ?? sheet.name]
		)) as unknown as { affectedRows: number };
		const id = await tx.insert('INSERT INTO project_proposal (project_id, sheet, summary, source) VALUES (?, ?, ?, ?)', [
			projectId,
			JSON.stringify(sheet),
			summary || null,
			source?.slice(0, 100) ?? null
		]);
		return { id, action: projectId === null ? 'create' : 'update', replaced: Number(replaced.affectedRows) };
	});
}

/** Status of a proposal, for the MCP `get_proposal` tool */
export async function proposalStatus(id: number) {
	const [row] = await writeQuery<{ status: string; project: string | null; decided_at: string | null }>(
		`SELECT pp.status, p.name AS project, DATE_FORMAT(pp.decided_at, '%Y-%m-%dT%H:%i:%s') AS decided_at
		FROM project_proposal pp LEFT JOIN project p ON p.id = pp.project_id WHERE pp.id = ?`,
		[id]
	);
	if (!row) throw new EditError('Unknown proposal', 404);
	return { id, status: row.status, project: row.project, decidedAt: row.decided_at };
}

/** Number of proposals waiting for the owner (header badge) */
export async function pendingCount(): Promise<number> {
	const [row] = await writeQuery<{ count: number }>("SELECT COUNT(*) AS count FROM project_proposal WHERE status = 'pending'");
	return Number(row.count);
}

/** Pending proposals with what they change, and the choices of the decision dialog */
export async function listPending(): Promise<ProposalList> {
	const [rows, skills, categories, experiences] = await Promise.all([
		writeQuery<{
			id: number;
			project_id: number | null;
			sheet: string;
			summary: string | null;
			source: string | null;
			created_at: string;
		}>(
			`SELECT pp.id, pp.project_id, pp.sheet, pp.summary, pp.source,
				DATE_FORMAT(pp.created_at, '%Y-%m-%dT%H:%i:%s') AS created_at
			FROM project_proposal pp
			WHERE pp.status = 'pending' ORDER BY pp.created_at, pp.id`
		),
		writeQuery<{ name: string }>('SELECT name FROM skill'),
		writeQuery<{ id: number; name: string | null; code: string }>(
			`SELECT c.id, c.code, t.name FROM skill_category c
			LEFT JOIN skill_category_i18n t ON t.skill_category_id = c.id AND t.locale = ?
			ORDER BY c.position, c.id`,
			[baseLocale]
		),
		writeQuery<{ id: number; title: string | null; organization: string | null; start_date: string }>(
			`SELECT e.id, t.title, o.name AS organization, e.start_date
			FROM experience e
			LEFT JOIN experience_i18n t ON t.experience_id = e.id AND t.locale = ?
			LEFT JOIN organization o ON o.id = e.organization_id
			ORDER BY e.start_date DESC, e.id`,
			[baseLocale]
		)
	]);
	const known = new Set(skills.map((skill) => skill.name.toLowerCase()));
	const proposals: ProposalView[] = [];
	for (const row of rows) {
		const sheet = parseSheet(JSON.parse(row.sheet));
		const current = row.project_id === null ? null : await sheetOf(Number(row.project_id));
		const employer = sheet.employer?.toLowerCase();
		// "IOMEDIA" or "IOMEDIA SA": either name may contain the other
		const suggested = employer
			? experiences.find((experience) => {
					const organization = experience.organization?.toLowerCase();
					return organization ? organization.includes(employer) || employer.includes(organization) : false;
				})
			: undefined;
		proposals.push({
			id: Number(row.id),
			projectId: row.project_id === null ? null : Number(row.project_id),
			sheet,
			current: current?.sheet ?? null,
			currentExperienceId: current?.experienceId ?? null,
			summary: row.summary ?? '',
			source: row.source,
			createdAt: row.created_at,
			newTechnologies: sheet.technologies.map(({ name }) => name).filter((name) => !known.has(name.toLowerCase())),
			suggestedExperienceId: suggested ? Number(suggested.id) : null
		});
	}
	return {
		proposals,
		categories: categories.map((category) => ({ id: Number(category.id), name: category.name ?? category.code })),
		experiences: experiences.map((experience) => ({
			id: Number(experience.id),
			label: [experience.title, experience.organization, experience.start_date.slice(0, 4)].filter(Boolean).join(' · ')
		}))
	};
}

/** Skills of the technologies with their versions, creating the new ones in their chosen category */
async function technologyLinks(
	tx: Transaction,
	technologies: SheetTechnology[],
	newSkills: Record<string, number | null>
): Promise<Pick<ProjectEdit, 'skillIds' | 'skillVersions'>> {
	const rows = await tx.query<{ id: number; name: string }>('SELECT id, name FROM skill');
	const byName = new Map(rows.map((row) => [row.name.toLowerCase(), Number(row.id)]));
	const ids: number[] = [];
	const versions: Record<number, string> = {};
	const link = (id: number, version: string) => {
		ids.push(id);
		if (version) versions[id] = version;
	};
	for (const { name, version } of technologies) {
		const existing = byName.get(name.toLowerCase());
		if (existing !== undefined) {
			link(existing, version);
			continue;
		}
		const categoryId = newSkills[name];
		if (categoryId === null || categoryId === undefined) continue; // left out by the owner
		const [category] = await tx.query<{ next: number }>(
			`SELECT COALESCE(MAX(s.position), 0) + 1 AS next FROM skill_category c
			LEFT JOIN skill s ON s.category_id = c.id WHERE c.id = ? GROUP BY c.id`,
			[categoryId]
		);
		if (!category) throw new EditError(`newSkills: unknown category for "${name}"`);
		const id = await tx.insert(
			'INSERT INTO skill (category_id, name, in_stack, on_site, on_cv, position) VALUES (?, ?, FALSE, TRUE, TRUE, ?)',
			[categoryId, name, Number(category.next)]
		);
		byName.set(name.toLowerCase(), id);
		link(id, version);
	}
	return { skillIds: ids, skillVersions: versions };
}

/** Accepts (writes the project) or rejects a pending proposal; returns the project id when accepted. */
export async function decide(id: number, decision: ProposalDecision): Promise<number | null> {
	if (decision.action !== 'accept' && decision.action !== 'reject') throw new EditError("action: 'accept' or 'reject'");
	return writeTransaction(async (tx) => {
		const [row] = await tx.query<{ project_id: number | null; sheet: string }>(
			"SELECT project_id, sheet FROM project_proposal WHERE id = ? AND status = 'pending' FOR UPDATE",
			[id]
		);
		if (!row) throw new EditError('Unknown or already decided proposal', 404);
		if (decision.action === 'reject') {
			await tx.query("UPDATE project_proposal SET status = 'rejected', decided_at = NOW() WHERE id = ?", [id]);
			return null;
		}

		const sheet = parseSheet(JSON.parse(row.sheet));
		const projectId = row.project_id === null ? null : Number(row.project_id);
		const current = projectId === null ? null : await readProject(projectId);
		let experienceId: number | null;
		if (decision.experienceId !== undefined) {
			experienceId = decision.experienceId === null ? null : integer(decision.experienceId, 'experienceId', 1, 2 ** 32 - 1);
		} else {
			experienceId = current?.experienceId ?? null;
		}
		// The CV choice of a highlight is the owner's: kept when its French text is unchanged
		const onCv = new Set(current?.details.filter((detail) => detail.onCv).map((detail) => detail.text.fr));
		const newSkills = record(decision.newSkills ?? {}, 'newSkills') as Record<string, number | null>;
		const project: ProjectEdit = {
			name: sheet.name,
			url: sheet.url,
			experienceId,
			featured: sheet.featured,
			kind: sheet.kind,
			year: sheet.year,
			status: sheet.status,
			hosting: sheet.hosting,
			snippet: sheet.snippet,
			tasks: sheet.description,
			longDescription: { ...emptyLocalized(), ...sheet.longDescription },
			cvLongDescription: sheet.cvDescription === 'long',
			homeLongDescription: sheet.homeDescription === 'long',
			pageLongDescription: sheet.pageDescription === 'long',
			details: sheet.highlights.map((text) => ({ text, onCv: onCv.has(text.fr) })),
			...(await technologyLinks(tx, sheet.technologies, newSkills))
		};
		const saved = await saveProject(tx, project, projectId);
		await tx.query("UPDATE project_proposal SET status = 'accepted', decided_at = NOW(), project_id = ? WHERE id = ?", [
			saved,
			id
		]);
		return saved;
	});
}
