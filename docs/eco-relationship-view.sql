create view ewm_commercial.relationships with (security_barrier=true) as
select c.id, max(r.updated_at) filter(where r.kind='activity') as last_activity,
 count(distinct r.id) filter(where r.kind='followup' and r.status='Da fare') as pending,
 min(r.due) filter(where r.kind='followup' and r.status='Da fare') as next_due
from ewm_commercial.contacts c left join public.eco_records r on (r.company_id=c.id or r.contact_id=c.id) and r.kind in ('activity','followup')
group by c.id;
revoke all on ewm_commercial.relationships from public,anon,authenticated;
grant select on ewm_commercial.relationships to ewm_commercial_reader;
