ALTER TABLE commercial_discovery ADD COLUMN initialized boolean NOT NULL DEFAULT false;
UPDATE commercial_discovery SET initialized=true WHERE enabled OR outcome IS NOT NULL;
