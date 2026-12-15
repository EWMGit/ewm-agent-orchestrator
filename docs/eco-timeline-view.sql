-- Apply only after approval by the CRM owner. No change to CRM records.
BEGIN;
CREATE VIEW ewm_commercial.timeline WITH (security_barrier=true) AS
SELECT c.id AS contact_id,r.kind,r.due,
 CASE WHEN r.data->>'start' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
      THEN r.data->>'start' END AS start_time,
 CASE WHEN r.kind='event' THEN 'Agenda'
      WHEN r.data->>'type' IN ('Email','Chiamata','Messaggio','Incontro','WhatsApp')
      THEN r.data->>'type' ELSE 'Attività' END AS channel,
 left(r.title,160) AS title,left(r.status,80) AS status
FROM ewm_commercial.contacts c
JOIN public.eco_records r ON c.id=r.contact_id OR c.id=r.company_id
WHERE r.kind IN ('activity','event') AND r.due IS NOT NULL
 AND r.status IS DISTINCT FROM 'Contatto suggerito';
REVOKE ALL ON ewm_commercial.timeline FROM PUBLIC,anon,authenticated;
GRANT SELECT ON ewm_commercial.timeline TO ewm_commercial_reader;
COMMIT;
