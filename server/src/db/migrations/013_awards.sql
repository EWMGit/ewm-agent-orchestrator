ALTER TABLE sales_office ADD COLUMN awards_due timestamptz NOT NULL DEFAULT now(), ADD COLUMN awards_status text;
CREATE TABLE sales_awards(code text PRIMARY KEY, published date NOT NULL,buyer text NOT NULL,title text NOT NULL, winners text[] NOT NULL, contacts jsonb NOT NULL,cigs text[] NOT NULL,checked timestamptz NOT NULL DEFAULT now());
ALTER TABLE commercial_cases ADD COLUMN award text REFERENCES sales_awards(code);
CREATE INDEX award_once ON commercial_cases(award,lower(company)) WHERE award IS NOT NULL;
CREATE INDEX award_dates ON sales_awards(published DESC);
ALTER TABLE sales_awards ADD COLUMN anac_link text;
INSERT INTO sales_awards(code,published,buyer,title,winners,contacts,cigs,anac_link) VALUES
('ANAC-BE353C6D8A','2026-12-11','Comune di Bitonto','Recupero di organico EER 20.01.08 presso impianto a Modugno, servizio per tre mesi.','{"TERSAN PUGLIA"}','null','{BE353C6D8A}','https://pubblicitalegale.anticorruzione.it/bandi/475b538f-4478-43dd-b97d-51f07ad21a7f');
