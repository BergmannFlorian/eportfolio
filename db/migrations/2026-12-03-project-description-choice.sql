-- Like the CV, the home page and the projects page show the short or the long
-- description of a project, chosen in the project editor (the short one while the long
-- one is empty). Run once on the production database, before deploying.

ALTER TABLE project
	ADD COLUMN home_long_description BOOLEAN NOT NULL DEFAULT FALSE AFTER cv_long_description,
	ADD COLUMN page_long_description BOOLEAN NOT NULL DEFAULT FALSE AFTER home_long_description;
