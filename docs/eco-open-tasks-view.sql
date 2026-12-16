BEGIN;
CREATE VIEW ewm_commercial.open_tasks WITH (security_barrier=true) AS
SELECT id, left(title, 240) AS title, due
FROM public.eco_records
WHERE kind = 'task' AND status <> 'Completato';
REVOKE ALL ON ewm_commercial.open_tasks FROM PUBLIC, anon, authenticated;
GRANT SELECT ON ewm_commercial.open_tasks TO ewm_commercial_reader;
COMMIT;
