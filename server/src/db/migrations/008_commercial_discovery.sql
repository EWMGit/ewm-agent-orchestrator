ALTER TABLE commercial_cases ADD COLUMN discovered_lei text UNIQUE;
CREATE TABLE commercial_discovery (
 id integer PRIMARY KEY CHECK(id=1),
 enabled boolean NOT NULL DEFAULT false,
 cursor_no integer NOT NULL DEFAULT 0,
 next_run timestamptz NOT NULL DEFAULT now(),
 outcome text
);
INSERT INTO commercial_discovery(id) VALUES(1);
