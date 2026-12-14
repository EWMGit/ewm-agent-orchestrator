CREATE TABLE sales_office (
 id int primary key check(id=1), goal text not null default 'Individuare gestori italiani e fabbisogni documentati di igiene urbana',
 territory text not null default '', knowledge text not null default 'EWM supporta RFID, CCR, gestione flotta, app cittadini e operatori, contact center e dati per TARIP. Verificare sempre le specifiche.',
 next_scan timestamptz not null default now(), scan_status text, revision int not null default 1
);
INSERT INTO sales_office(id) values(1);
CREATE TABLE sales_notices (
 code text primary key, buyer text not null, title text not null, description text not null,
 published date not null, deadline date, link text not null, checked timestamptz default now(), queued boolean default false
);
ALTER TABLE commercial_cases ADD COLUMN notice text REFERENCES sales_notices(code), ADD COLUMN context jsonb,
 ADD COLUMN assessment jsonb, ADD COLUMN feedback text default '', ADD COLUMN corrections int default 0,
 ADD COLUMN decision text default 'open', ADD COLUMN priority int not null default 0;
CREATE INDEX by_notice_case ON commercial_cases(notice) WHERE notice IS NOT NULL;
CREATE TABLE sales_events (
 id bigserial primary key, case_id uuid references commercial_cases(id), actor text not null, action text not null,
 detail text not null, created timestamptz default now()
);
CREATE TABLE sales_actions (
 id uuid primary key default gen_random_uuid(), case_id uuid references commercial_cases(id), channel text not null,
 recipient text not null, body text not null, status text not null default 'pending', created timestamptz default now(),
 reviewed timestamptz, reviewer text, reason text
);
CREATE UNIQUE INDEX one_action ON sales_actions(case_id,channel,recipient,md5(body));
CREATE TABLE sales_messages(id bigserial primary key, role int not null, question text not null, answer text not null, created timestamptz default now());
CREATE TABLE sales_checks(name text primary key, minutes int not null, next_run timestamptz not null default now(), checked timestamptz, result text, history jsonb default '{}');
INSERT INTO sales_checks(name,minutes) VALUES ('Follow-up CRM',30),('Opportunità',120),('Concorrenti',1440),('Strategia',10080);
