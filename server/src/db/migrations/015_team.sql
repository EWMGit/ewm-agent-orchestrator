CREATE TABLE sales_memory (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), scope text NOT NULL CHECK(scope IN ('azienda','ruolo','cliente','strategia')),
 company text NOT NULL DEFAULT '', role int CHECK(role BETWEEN 0 AND 4), body text NOT NULL, actor text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), retired timestamptz
);
CREATE INDEX sales_memory_active ON sales_memory(scope,lower(company),created DESC) WHERE retired IS NULL;
CREATE TABLE sales_tasks (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor text NOT NULL, company text NOT NULL, instruction text NOT NULL,
 route int[] NOT NULL, history jsonb NOT NULL DEFAULT '[]', step int NOT NULL DEFAULT 0,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','review','done','blocked','cancelled')),
 attempts int NOT NULL DEFAULT 0, due timestamptz NOT NULL DEFAULT now(), created timestamptz NOT NULL DEFAULT now(),
 updated timestamptz NOT NULL DEFAULT now(), version int NOT NULL DEFAULT 0
);
CREATE INDEX sales_tasks_queue ON sales_tasks(created) WHERE state='queued';
