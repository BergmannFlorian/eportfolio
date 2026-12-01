-- Skill levels become manual (edited in the skills dialog) instead of being computed
-- from the dates of use. Run once on the production database, before deploying.
-- The UPDATE keeps the levels the site shows today, with the rule the code used:
-- last use (an experience, ongoing = today; a personal project online or in progress =
-- today, archived = end of its year), then `top` < 2 years, `bottom` > 5 years, `mid`
-- otherwise. Skills without such a use keep NULL (no level: left out of the CV table).

ALTER TABLE skill ADD COLUMN level ENUM('top', 'mid', 'bottom') NULL DEFAULT NULL AFTER on_cv;

UPDATE skill s
JOIN (
	SELECT skill_id, MAX(last_used) AS last_used
	FROM (
		SELECT es.skill_id, COALESCE(e.end_date, CURDATE()) AS last_used
		FROM experience_skill es
		JOIN experience e ON e.id = es.experience_id
		UNION ALL
		SELECT ps.skill_id,
			CASE
				WHEN p.status IN ('online', 'in_progress') THEN CURDATE()
				ELSE CAST(CONCAT(p.year, '-12-31') AS DATE)
			END
		FROM project_skill ps
		JOIN project p ON p.id = ps.project_id
		WHERE p.experience_id IS NULL
			AND (p.status IN ('online', 'in_progress') OR p.year IS NOT NULL)
	) uses
	GROUP BY skill_id
) used ON used.skill_id = s.id
SET s.level = CASE
	WHEN used.last_used > DATE_SUB(CURDATE(), INTERVAL 2 YEAR) THEN 'top'
	WHEN used.last_used < DATE_SUB(CURDATE(), INTERVAL 5 YEAR) THEN 'bottom'
	ELSE 'mid'
END;
