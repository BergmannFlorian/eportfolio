import { describe, expect, it } from 'vitest';
import { personalOnlySkillIds } from './skills.js';

describe('personalOnlySkillIds', () => {
	it('keeps the skills of personal projects that no experience nor client project uses', () => {
		const ids = personalOnlySkillIds(
			[{ skillIds: [1, 2] }],
			[
				{ experienceId: null, skillIds: [1, 3, 4, 5] },
				{ experienceId: null, skillIds: [5] },
				// A project made for an experience counts as professional use
				{ experienceId: 7, skillIds: [4, 6] }
			]
		);
		expect([...ids].sort()).toEqual([3, 5]);
	});

	it('is empty without personal projects', () => {
		expect(personalOnlySkillIds([{ skillIds: [1] }], [{ experienceId: 7, skillIds: [2] }]).size).toBe(0);
	});
});
