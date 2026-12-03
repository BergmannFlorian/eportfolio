/**
 * Project sheets proposed through the MCP server of the site (/mcp) by Claude Code chats
 * opened in other project folders, and accepted or rejected by the owner on the site.
 */

import type { Localized, PROJECT_KINDS, PROJECT_STATUSES } from './edit.js';

/** A project as described by a sheet: the editable fields, technologies by name */
export interface ProjectSheet {
	/** Not translated */
	name: string;
	/** Organization the project was made for, null for a personal project */
	employer: string | null;
	/** Shown on the home page (the owner decides) */
	featured: boolean;
	kind: '' | (typeof PROJECT_KINDS)[number];
	url: string;
	year: number | null;
	status: '' | (typeof PROJECT_STATUSES)[number];
	hosting: string;
	snippet: string;
	/** Skills by catalog name, with the version used by this project ('' if unknown);
	 * unknown names become new skills when the owner accepts */
	technologies: SheetTechnology[];
	/** Short description, one paragraph per item (usually one) */
	description: Localized[];
	longDescription: Localized;
	/** Description shown on the CV, the home page and the projects page (the owner decides) */
	cvDescription: DescriptionChoice;
	homeDescription: DescriptionChoice;
	pageDescription: DescriptionChoice;
	highlights: Localized[];
}

export type DescriptionChoice = 'short' | 'long';

export interface SheetTechnology {
	name: string;
	version: string;
}

export interface ProposalView {
	id: number;
	/** null: a new project */
	projectId: number | null;
	sheet: ProjectSheet;
	/** The project as it is now, null for a new one */
	current: ProjectSheet | null;
	/** Experience of the current project (kept when accepting an update) */
	currentExperienceId: number | null;
	summary: string;
	/** Name of the OAuth client that proposed it ('Claude Code', 'Claude'…) */
	source: string | null;
	createdAt: string;
	/** Technologies not in the skill catalog yet */
	newTechnologies: string[];
	/** Experience matching the employer of a new client project, if any */
	suggestedExperienceId: number | null;
}

/** GET /admin/proposals */
export interface ProposalList {
	proposals: ProposalView[];
	categories: { id: number; name: string }[];
	experiences: { id: number; label: string }[];
}

/** POST /admin/proposals/<id> */
export interface ProposalDecision {
	action: 'accept' | 'reject';
	/** Experience of the project (accept), null for a personal project */
	experienceId?: number | null;
	/** Category of each new technology, null to leave it out (accept) */
	newSkills?: Record<string, number | null>;
}

/** An OAuth client the owner authorized ("Connected apps") */
export interface ConnectedClient {
	id: string;
	name: string;
	createdAt: string;
	lastUsedAt: string | null;
}
