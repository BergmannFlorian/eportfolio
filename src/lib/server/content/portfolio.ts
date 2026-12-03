import { cefrPercent, levelText } from '#lib/content/cefr.js';
import { skillLabel, type SkillLevel } from '#lib/cv/skills.js';
import { m } from '#lib/paraglide/messages.js';
import { query } from '#lib/server/db/index.js';
import { baseLocale, type Locale } from '#lib/paraglide/runtime.js';

/**
 * Loads the whole portfolio for one locale in a handful of queries.
 * Translated columns fall back to the base locale (fr) when a translation is missing.
 * The address and the references are never selected; the birthdate is only
 * used to compute the age.
 */

export interface Portfolio {
	locale: Locale;
	person: {
		name: string;
		email: string;
		postalCode: string | null;
		city: string | null;
		age: number | null;
		photoUrl: string | null;
		/** Uploaded portrait (file name in UPLOADS_DIR) and its description */
		photoFile: string | null;
		photoAlt: string;
		headline: string;
		bio: string;
		about: string;
		cvTitle: string;
	};
	socials: { network: string; url: string }[];
	facts: { icon: string | null; onSite: boolean; onCv: boolean; label: string; value: string }[];
	languages: { code: string; cefr: string; percent: number; name: string; level: string }[];
	hobbies: { name: string; reason: string }[];
	certificates: { title: string; issuer: string | null; issuedOn: string; url: string | null }[];
	/** In display order; onCv: a column of the CV skills table */
	categories: { id: number; code: string; name: string; onCv: boolean }[];
	/** In display order (category, then skill); onCv: on the CV when its category is too */
	skills: {
		id: number;
		categoryId: number;
		name: string;
		inStack: boolean;
		onSite: boolean;
		onCv: boolean;
		/** Row of the CV skills table, null: not in it */
		level: SkillLevel | null;
	}[];
	experiences: Experience[];
	/** All projects, including personal ones not tied to an experience */
	projects: (Project & { experienceId: number | null })[];
}

export interface Experience {
	id: number;
	kind: 'job' | 'education' | 'other';
	category: string;
	organization: string | null;
	organizationId: number | null;
	/** Uploaded logo of the organization (file name in UPLOADS_DIR) */
	organizationLogo: string | null;
	start: string;
	end: string | null;
	onSite: boolean;
	title: string;
	/** Title in the base locale, used to build locale-independent ids */
	baseTitle: string;
	degree: string | null;
	tasks: string[];
	skillIds: number[];
	/** Version of each skill for this experience (same order as skillIds), null when unset */
	skillVersions: (string | null)[];
	projects: Project[];
}

export type ProjectKind = 'website' | 'script' | 'app';
export type ProjectStatus = 'online' | 'in_progress' | 'archived';

export interface Project {
	id: number;
	name: string;
	url: string | null;
	image: string | null;
	/** Uploaded image (file name in UPLOADS_DIR) and its description */
	imageFile: string | null;
	imageAlt: string;
	/** Besides the short description (the tasks), '' when unset */
	longDescription: string;
	/** The CV shows the long description instead of the short one */
	cvLongDescription: boolean;
	/** Same choice for the home page and the projects page */
	homeLongDescription: boolean;
	pageLongDescription: boolean;
	featured: boolean;
	kind: ProjectKind | null;
	year: number | null;
	status: ProjectStatus | null;
	hosting: string | null;
	/** Usage example (shell command…), shown as code */
	snippet: string | null;
	position: number;
	tasks: string[];
	details: string[];
	/** The details ticked for the CV, in order */
	cvDetails: string[];
	/** Technologies used (project_skill), by category then position, with their version ("Symfony 7") */
	skills: string[];
	skillIds: number[];
	/** Version of each technology for this project (same order as skillIds), null when unset */
	skillVersions: (string | null)[];
}

/** Age in completed years at `now` from a "YYYY-MM-DD" birthdate. */
export function ageFromIso(birthdate: string, now = new Date()): number {
	const [year, month, day] = birthdate.split('-').map(Number);
	let age = now.getFullYear() - year;
	const hadBirthday =
		now.getMonth() + 1 > month || (now.getMonth() + 1 === month && now.getDate() >= day);
	if (!hadBirthday) age--;
	return age;
}

const bool = (value: unknown) => Number(value) === 1;

/** SQL for a translated column with fallback: COALESCE(t.col, b.col) */
const tr = (column: string, alias = column) => `COALESCE(t.${column}, b.${column}) AS ${alias}`;

async function fetchPortfolio(locale: Locale): Promise<Portfolio> {
	const l = [locale, baseLocale];

	const [people, socials, facts, languages, hobbies, certificates, categories, skills] =
		await Promise.all([
			query<Record<string, string | null>>(
				`SELECT p.id, p.name, p.email, p.postal_code, p.city, p.birthdate, p.photo_url, p.photo_file,
					${tr('headline')}, ${tr('bio')}, ${tr('about')}, ${tr('cv_title')}, ${tr('photo_alt')}
				FROM person p
				LEFT JOIN person_i18n t ON t.person_id = p.id AND t.locale = ?
				LEFT JOIN person_i18n b ON b.person_id = p.id AND b.locale = ?
				ORDER BY p.id LIMIT 1`,
				l
			),
			query<{ network: string; url: string }>(
				`SELECT network, url FROM social_link ORDER BY position, id`
			),
			query<{ icon: string | null; on_site: number; on_cv: number; label: string; value: string }>(
				`SELECT f.icon, f.on_site, f.on_cv, ${tr('label')}, ${tr('value')}
				FROM fact f
				LEFT JOIN fact_i18n t ON t.fact_id = f.id AND t.locale = ?
				LEFT JOIN fact_i18n b ON b.fact_id = f.id AND b.locale = ?
				ORDER BY f.position, f.id`,
				l
			),
			query<{ code: string; cefr: string; percent: number; name: string; level: string }>(
				`SELECT pl.language_code AS code, pl.cefr, pl.percent,
					COALESCE(ln.name, lb.name) AS name, ${tr('level_label', 'level')}
				FROM person_language pl
				LEFT JOIN language_i18n ln ON ln.language_code = pl.language_code AND ln.locale = ?
				LEFT JOIN language_i18n lb ON lb.language_code = pl.language_code AND lb.locale = ?
				LEFT JOIN person_language_i18n t ON t.person_language_id = pl.id AND t.locale = ?
				LEFT JOIN person_language_i18n b ON b.person_language_id = pl.id AND b.locale = ?
				ORDER BY pl.position, pl.id`,
				[...l, ...l]
			),
			query<{ name: string; reason: string | null }>(
				`SELECT ${tr('name')}, ${tr('reason')}
				FROM hobby h
				LEFT JOIN hobby_i18n t ON t.hobby_id = h.id AND t.locale = ?
				LEFT JOIN hobby_i18n b ON b.hobby_id = h.id AND b.locale = ?
				ORDER BY h.position, h.id`,
				l
			),
			query<{ title: string; issuer: string | null; issued_on: string; url: string | null }>(
				`SELECT title, issuer, issued_on, url FROM certificate ORDER BY issued_on, id`
			),
			query<{ id: number; code: string; on_cv: number; name: string | null }>(
				`SELECT c.id, c.code, c.on_cv, ${tr('name')}
				FROM skill_category c
				LEFT JOIN skill_category_i18n t ON t.skill_category_id = c.id AND t.locale = ?
				LEFT JOIN skill_category_i18n b ON b.skill_category_id = c.id AND b.locale = ?
				ORDER BY c.position, c.id`,
				l
			),
			query<{
				id: number;
				category_id: number;
				name: string;
				in_stack: number;
				on_site: number;
				on_cv: number;
				level: SkillLevel | null;
			}>(
				`SELECT s.id, s.category_id, s.name, s.in_stack, s.on_site, s.on_cv, s.level
				FROM skill s JOIN skill_category c ON c.id = s.category_id
				ORDER BY c.position, c.id, s.position, s.id`
			)
		]);

	const [experiences, tasks, experienceSkills, projects, items, projectSkills] = await Promise.all([
		query<{
			id: number;
			kind: Experience['kind'];
			category: string;
			organization: string | null;
			organization_id: number | null;
			logo_file: string | null;
			start_date: string;
			end_date: string | null;
			on_site: number;
			title: string;
			base_title: string;
			degree: string | null;
		}>(
			`SELECT e.id, e.kind, e.category, o.name AS organization, e.organization_id, o.logo_file, e.start_date, e.end_date, e.on_site,
				${tr('title')}, b.title AS base_title, ${tr('degree')}
			FROM experience e
			LEFT JOIN organization o ON o.id = e.organization_id
			LEFT JOIN experience_i18n t ON t.experience_id = e.id AND t.locale = ?
			LEFT JOIN experience_i18n b ON b.experience_id = e.id AND b.locale = ?
			ORDER BY e.kind, e.position, e.start_date DESC, e.id`,
			l
		),
		query<{ experience_id: number; text: string }>(
			`SELECT k.experience_id, ${tr('text')}
			FROM experience_task k
			LEFT JOIN experience_task_i18n t ON t.experience_task_id = k.id AND t.locale = ?
			LEFT JOIN experience_task_i18n b ON b.experience_task_id = k.id AND b.locale = ?
			ORDER BY k.experience_id, k.position, k.id`,
			l
		),
		query<{ experience_id: number; skill_id: number; version: string | null }>(
			`SELECT es.experience_id, es.skill_id, es.version
			FROM experience_skill es JOIN skill s ON s.id = es.skill_id
			ORDER BY es.experience_id, s.category_id, s.position, s.id`
		),
		query<{
			id: number;
			experience_id: number | null;
			name: string;
			url: string | null;
			image: string | null;
			image_file: string | null;
			image_alt: string | null;
			long_description: string | null;
			cv_long_description: number;
			home_long_description: number;
			page_long_description: number;
			featured: number;
			kind: ProjectKind | null;
			year: number | null;
			status: ProjectStatus | null;
			hosting: string | null;
			snippet: string | null;
			position: number;
		}>(
			`SELECT p.id, p.experience_id, p.name, p.url, p.image, p.image_file, ${tr('image_alt')},
				${tr('long_description')}, p.featured, p.cv_long_description,
				p.home_long_description, p.page_long_description, p.kind, p.year, p.status, p.hosting, p.snippet, p.position
			FROM project p
			LEFT JOIN project_i18n t ON t.project_id = p.id AND t.locale = ?
			LEFT JOIN project_i18n b ON b.project_id = p.id AND b.locale = ?
			ORDER BY p.position, p.id`,
			l
		),
		query<{ project_id: number; kind: 'task' | 'detail'; on_cv: number; text: string }>(
			`SELECT i.project_id, i.kind, i.on_cv, ${tr('text')}
			FROM project_item i
			LEFT JOIN project_item_i18n t ON t.project_item_id = i.id AND t.locale = ?
			LEFT JOIN project_item_i18n b ON b.project_item_id = i.id AND b.locale = ?
			ORDER BY i.project_id, i.kind, i.position, i.id`,
			l
		),
		query<{ project_id: number; skill_id: number; name: string; version: string | null }>(
			`SELECT ps.project_id, ps.skill_id, s.name, ps.version
			FROM project_skill ps JOIN skill s ON s.id = ps.skill_id
			ORDER BY ps.project_id, s.category_id, s.position, s.id`
		)
	]);

	const person = people[0];
	if (!person) throw new Error('No person found in the database');

	const projectList: (Project & { experienceId: number | null })[] = projects.map((p) => ({
		id: p.id,
		experienceId: p.experience_id,
		name: p.name,
		url: p.url,
		image: p.image,
		imageFile: p.image_file,
		imageAlt: p.image_alt ?? '',
		longDescription: p.long_description ?? '',
		cvLongDescription: bool(p.cv_long_description),
		homeLongDescription: bool(p.home_long_description),
		pageLongDescription: bool(p.page_long_description),
		featured: bool(p.featured),
		kind: p.kind,
		year: p.year,
		status: p.status,
		hosting: p.hosting,
		snippet: p.snippet,
		position: p.position,
		tasks: items.filter((i) => i.project_id === p.id && i.kind === 'task').map((i) => i.text),
		details: items.filter((i) => i.project_id === p.id && i.kind === 'detail').map((i) => i.text),
		cvDetails: items.filter((i) => i.project_id === p.id && i.kind === 'detail' && bool(i.on_cv)).map((i) => i.text),
		skills: projectSkills.filter((ps) => ps.project_id === p.id).map((ps) => skillLabel(ps.name, ps.version)),
		skillIds: projectSkills.filter((ps) => ps.project_id === p.id).map((ps) => ps.skill_id),
		skillVersions: projectSkills.filter((ps) => ps.project_id === p.id).map((ps) => ps.version)
	}));

	return {
		locale,
		person: {
			name: person.name ?? '',
			email: person.email ?? '',
			postalCode: person.postal_code,
			city: person.city,
			age: person.birthdate ? ageFromIso(person.birthdate) : null,
			photoUrl: person.photo_url,
			photoFile: person.photo_file,
			photoAlt: person.photo_alt ?? '',
			headline: person.headline ?? '',
			bio: person.bio ?? '',
			about: person.about ?? '',
			cvTitle: person.cv_title ?? ''
		},
		socials,
		facts: facts.map((f) => ({
			icon: f.icon,
			onSite: bool(f.on_site),
			onCv: bool(f.on_cv),
			label: f.label,
			value: f.value
		})),
		// The bar and the CEFR code of the level follow the CEFR level; the stored percent
		// only serves levels outside the scale
		languages: languages.map((language) => ({
			...language,
			level: levelText(language.cefr, language.level ?? '', m.language_native({}, { locale })),
			percent: cefrPercent(language.cefr, Number(language.percent))
		})),
		hobbies: hobbies.map((h) => ({ name: h.name, reason: h.reason ?? '' })),
		certificates: certificates.map((c) => ({
			title: c.title,
			issuer: c.issuer,
			issuedOn: c.issued_on,
			url: c.url
		})),
		categories: categories.map((c) => ({ id: c.id, code: c.code, name: c.name ?? c.code, onCv: bool(c.on_cv) })),
		skills: skills.map((s) => ({
			id: s.id,
			categoryId: s.category_id,
			name: s.name,
			inStack: bool(s.in_stack),
			onSite: bool(s.on_site),
			onCv: bool(s.on_cv),
			level: s.level
		})),
		experiences: experiences.map((e) => ({
			id: e.id,
			kind: e.kind,
			category: e.category,
			organization: e.organization,
			organizationId: e.organization_id,
			organizationLogo: e.logo_file,
			start: e.start_date,
			end: e.end_date,
			onSite: bool(e.on_site),
			title: e.title ?? '',
			baseTitle: e.base_title ?? e.title ?? '',
			degree: e.degree,
			tasks: tasks.filter((k) => k.experience_id === e.id).map((k) => k.text),
			skillIds: experienceSkills.filter((s) => s.experience_id === e.id).map((s) => s.skill_id),
			skillVersions: experienceSkills.filter((s) => s.experience_id === e.id).map((s) => s.version),
			projects: projectList.filter((p) => p.experienceId === e.id)
		})),
		projects: projectList
	};
}

// Content changes rarely: keep each locale in memory for a short time.
const CACHE_TTL_MS = 60_000;
const cache = new Map<Locale, { expires: number; value: Promise<Portfolio> }>();

export function loadPortfolio(locale: Locale): Promise<Portfolio> {
	const hit = cache.get(locale);
	if (hit && hit.expires > Date.now()) return hit.value;
	const value = fetchPortfolio(locale);
	cache.set(locale, { expires: Date.now() + CACHE_TTL_MS, value });
	// Never cache a failure
	value.catch(() => cache.delete(locale));
	return value;
}

export function clearContentCache(): void {
	cache.clear();
}
