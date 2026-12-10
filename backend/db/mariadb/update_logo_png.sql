-- school_profile.logo_storage_key -> /logo.png (9 Dec 2026).
--
-- The revised BAJC seal ships as frontend/public/logo.png with a transparent
-- background, so it sits cleanly on the report card, transcript and print lists.
-- Reports read the logo from this column, so an existing database keeps showing the
-- old /logo.jpeg until this runs. Only rows still on the old default are touched;
-- a school that has set its own logo URL is left alone.
--
-- Re-runnable: the second run matches no rows.
--
-- Run (from backend/):
--   .\.venv\Scripts\python.exe db\mariadb\apply_sql.py db\mariadb\update_logo_png.sql
-- `sims_final.sql` and `seed_demo.py` already use /logo.png, so a fresh database does not need this.

UPDATE `school_profile`
   SET `logo_storage_key` = '/logo.png'
 WHERE `logo_storage_key` = '/logo.jpeg';
