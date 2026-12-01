/**
 * Skills used only in personal projects, marked with an asterisk on the CV: used by at
 * least one personal project, and by no experience nor any project made for one.
 * (The level of a skill is chosen by the owner: skill.level.)
 */
export function personalOnlySkillIds(
	experiences: { skillIds: number[] }[],
	projects: { experienceId: number | null; skillIds: number[] }[]
): Set<number> {
	const professional = new Set([
		...experiences.flatMap((experience) => experience.skillIds),
		...projects.filter((project) => project.experienceId !== null).flatMap((project) => project.skillIds)
	]);
	return new Set(
		projects
			.filter((project) => project.experienceId === null)
			.flatMap((project) => project.skillIds)
			.filter((id) => !professional.has(id))
	);
}
