-- Highlights of a personal project can be shown on the CV, under its description:
-- the owner ticks them in the project editor. Run once on the production database,
-- before deploying. None is shown until ticked.

ALTER TABLE project_item ADD COLUMN on_cv BOOLEAN NOT NULL DEFAULT FALSE AFTER kind;
