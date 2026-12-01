-- Projects get a long description besides the short one (the tasks), and choose which
-- one the CV shows. The site and the API keep using the short one; the API also
-- returns the long one.
-- Run once on an existing database (db/schema.sql already contains these columns).

ALTER TABLE project ADD COLUMN cv_long_description BOOLEAN NOT NULL DEFAULT FALSE AFTER featured;
ALTER TABLE project_i18n ADD COLUMN long_description TEXT NULL AFTER locale;
