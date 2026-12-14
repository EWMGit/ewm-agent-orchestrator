CREATE TABLE sales_crm_drafts(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor text NOT NULL,
 draft jsonb NOT NULL, created timestamptz NOT NULL DEFAULT now(), archived timestamptz
);
CREATE UNIQUE INDEX crm_draft_open ON sales_crm_drafts(md5(draft::text)) WHERE archived IS NULL;
