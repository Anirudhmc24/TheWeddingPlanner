-- 012: make projects.upi_id writable.
--
-- 001 declared the check with a {2,256} quantifier. Postgres caps regex repetition
-- counts at 255 and only compiles the pattern when the check is evaluated, so the
-- table was created fine but every non-null upi_id failed with 2201B. Same pattern,
-- with the upper bound at 255.
--
-- Down-migration: none. The previous constraint rejects every non-null value.

alter table public.projects
  drop constraint projects_upi_id_check,
  add constraint projects_upi_id_check
    check (upi_id is null or upi_id ~ '^[A-Za-z0-9._-]{2,255}@[A-Za-z][A-Za-z0-9.-]{1,63}$');
