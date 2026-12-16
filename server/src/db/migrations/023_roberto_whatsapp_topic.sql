-- Store only the topic of an outgoing reply, never the incoming text.
ALTER TABLE roberto_wa_out ADD COLUMN topic text CHECK (topic = 'srr');
