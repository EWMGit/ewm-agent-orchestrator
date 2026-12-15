-- Only opaque identifiers and aggregate commands. No phone numbers or message bodies.
CREATE TABLE roberto_wa_chat (
  peer text PRIMARY KEY,
  last_in timestamptz NOT NULL,
  consent_at timestamptz,
  stopped_at timestamptz
);
CREATE TABLE roberto_wa_out (
  event_key text PRIMARY KEY,
  peer text NOT NULL REFERENCES roberto_wa_chat(peer),
  created timestamptz NOT NULL DEFAULT now(),
  period date NOT NULL,
  state text NOT NULL DEFAULT 'reserved',
  remote_id text UNIQUE
);
CREATE INDEX roberto_wa_period ON roberto_wa_out(period);
CREATE TABLE roberto_wa_guard (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  halted boolean NOT NULL DEFAULT false
);
INSERT INTO roberto_wa_guard DEFAULT VALUES;
