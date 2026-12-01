-- Versions move from the skill names to the links: a project or an experience uses
-- "Symfony" in version "7"; the project shows "Symfony 7", the CV table "Symfony".
-- Run once on the production database (in one go: the merge uses temporary tables),
-- before deploying.

ALTER TABLE project_skill ADD COLUMN version VARCHAR(30) NULL AFTER skill_id;
ALTER TABLE experience_skill ADD COLUMN version VARCHAR(30) NULL AFTER skill_id;

-- Merges the versioned duplicates. Each group keeps one skill (the keeper: its id,
-- category, position), renamed without version; the links of the others move to it
-- with their version. Flags and level: the best of the group.
CREATE TEMPORARY TABLE skill_merge_name (
	source  VARCHAR(100) NOT NULL,
	keeper  VARCHAR(100) NOT NULL,
	version VARCHAR(30)  NULL,
	final   VARCHAR(100) NOT NULL
) DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
INSERT INTO skill_merge_name (source, keeper, version, final) VALUES
	('Symfony 5',       'Symfony 5', '5',  'Symfony'),
	('Symfony',         'Symfony 5', NULL, 'Symfony'),
	('Nuxt 2',          'Nuxt 2',    '2',  'Nuxt'),
	('Nuxt 3 / Bridge', 'Nuxt 2',    '3',  'Nuxt'),
	('Nuxt',            'Nuxt 2',    NULL, 'Nuxt'),
	('Vue.js',          'Vue.js',    NULL, 'Vue.js'),
	('Vue 2',           'Vue.js',    '2',  'Vue.js'),
	('Vue',             'Vue.js',    NULL, 'Vue.js');

-- By id; a name missing from the catalog is skipped
CREATE TEMPORARY TABLE skill_merge AS
	SELECT s.id AS source_id, k.id AS keeper_id, m.version, m.final
	FROM skill_merge_name m
	JOIN skill s ON s.name = m.source
	JOIN skill k ON k.name = m.keeper;

-- Links of the keeper itself get its version
UPDATE project_skill ps JOIN skill_merge m ON m.source_id = ps.skill_id AND m.source_id = m.keeper_id
	SET ps.version = m.version;
UPDATE experience_skill es JOIN skill_merge m ON m.source_id = es.skill_id AND m.source_id = m.keeper_id
	SET es.version = m.version;

-- Links of the others move to the keeper; a project or an experience using several
-- versions keeps them all ("2 / 3")
INSERT INTO project_skill (project_id, skill_id, version)
	SELECT ps.project_id, m.keeper_id, m.version
	FROM project_skill ps JOIN skill_merge m ON m.source_id = ps.skill_id AND m.source_id <> m.keeper_id
ON DUPLICATE KEY UPDATE version = CASE
	WHEN project_skill.version IS NULL THEN VALUES(version)
	WHEN VALUES(version) IS NULL OR VALUES(version) = project_skill.version THEN project_skill.version
	ELSE CONCAT(project_skill.version, ' / ', VALUES(version))
END;
INSERT INTO experience_skill (experience_id, skill_id, version)
	SELECT es.experience_id, m.keeper_id, m.version
	FROM experience_skill es JOIN skill_merge m ON m.source_id = es.skill_id AND m.source_id <> m.keeper_id
ON DUPLICATE KEY UPDATE version = CASE
	WHEN experience_skill.version IS NULL THEN VALUES(version)
	WHEN VALUES(version) IS NULL OR VALUES(version) = experience_skill.version THEN experience_skill.version
	ELSE CONCAT(experience_skill.version, ' / ', VALUES(version))
END;

-- Flags and level of the group (top < mid < bottom in the ENUM order)
UPDATE skill k JOIN (
	SELECT m.keeper_id,
		MAX(s.in_stack) AS in_stack, MAX(s.on_site) AS on_site, MAX(s.on_cv) AS on_cv,
		MIN(NULLIF(s.level + 0, 0)) AS level
	FROM skill_merge m JOIN skill s ON s.id = m.source_id
	GROUP BY m.keeper_id
) g ON g.keeper_id = k.id
SET k.in_stack = g.in_stack, k.on_site = g.on_site, k.on_cv = g.on_cv, k.level = ELT(g.level, 'top', 'mid', 'bottom');

-- The others go (their links were copied above), then the keepers lose the version
DELETE s FROM skill s JOIN skill_merge m ON m.source_id = s.id AND m.source_id <> m.keeper_id;
UPDATE skill k JOIN skill_merge m ON m.source_id = k.id AND m.source_id = m.keeper_id SET k.name = m.final;

DROP TEMPORARY TABLE skill_merge;
DROP TEMPORARY TABLE skill_merge_name;
