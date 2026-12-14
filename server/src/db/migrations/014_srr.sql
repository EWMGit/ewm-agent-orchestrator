CREATE TABLE sales_srr(id int PRIMARY KEY CHECK(id=1),started timestamptz NOT NULL DEFAULT now(),results jsonb NOT NULL DEFAULT '[]',finished timestamptz,failures int NOT NULL DEFAULT 0);
