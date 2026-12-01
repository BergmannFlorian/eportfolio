/**
 * CV level of a skill, chosen by the owner (skill.level): `top` = experienced,
 * `mid` = proficient, `bottom` = familiar. Shared by the /cv page and the API.
 */
export type SkillLevel = 'top' | 'mid' | 'bottom';

export const SKILL_LEVELS: readonly SkillLevel[] = ['top', 'mid', 'bottom'];

/** Code of a skill category ('langs', 'libs', 'tools'…), editable categories get one from their name */
export type SkillCategoryCode = string;

export interface RatedSkill {
	name: string;
	level: SkillLevel;
	/** Only used in personal projects (marked with an asterisk on the CV) */
	personalOnly: boolean;
}

/** Rated skills per category code */
export type RatedSkills = Record<SkillCategoryCode, RatedSkill[]>;

/** A column of the CV skills table: a category shown on the CV, in order */
export interface RatedCategory {
	code: SkillCategoryCode;
	name: string;
	skills: RatedSkill[];
}

/** "Symfony" + "7" → "Symfony 7": a skill as shown with a project (the CV table drops the version) */
export function skillLabel(name: string, version: string | null | undefined): string {
	return version ? `${name} ${version}` : name;
}
