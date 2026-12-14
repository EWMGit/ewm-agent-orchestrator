CREATE TABLE commercial_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 company text NOT NULL,
 evidence text NOT NULL DEFAULT '',
 weekly boolean NOT NULL DEFAULT false,
 step int NOT NULL DEFAULT 0 CHECK(step BETWEEN 0 AND 5),
 notes jsonb NOT NULL DEFAULT '[]',
 sources jsonb NOT NULL DEFAULT '[]',
 attempts int NOT NULL DEFAULT 0,
 error text,
 due timestamptz NOT NULL DEFAULT now(),
 updated timestamptz NOT NULL DEFAULT now(),
 created timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX commercial_active ON commercial_cases(lower(company)) WHERE step<5 OR weekly;
