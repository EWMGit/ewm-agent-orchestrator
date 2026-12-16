CREATE TABLE roberto_wa_turn (
  event_key text PRIMARY KEY REFERENCES roberto_wa_out(event_key) ON DELETE CASCADE,
  peer text NOT NULL REFERENCES roberto_wa_chat(peer) ON DELETE CASCADE,
  sent_at timestamptz NOT NULL,
  question text NOT NULL CHECK (length(question) <= 1000),
  answer text NOT NULL CHECK (length(answer) <= 1800)
);
CREATE INDEX roberto_wa_turn_peer ON roberto_wa_turn(peer, sent_at DESC);
CREATE INDEX roberto_wa_turn_expiry ON roberto_wa_turn(sent_at);
