import { createHmac, timingSafeEqual } from 'node:crypto';
import express from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { message, incoming, readWhatsApp } from '../orchestrator/roberto.js';

function equal(a: unknown, b: string) {
  return (
    typeof a === 'string' &&
    Buffer.byteLength(a) === Buffer.byteLength(b) &&
    timingSafeEqual(Buffer.from(a), Buffer.from(b))
  );
}
const payload = z.object({
  object: z.literal('whatsapp_business_account'),
  entry: z.array(
    z.object({
      changes: z.array(
        z.object({
          field: z.string(),
          value: z.object({
            metadata: z.object({ phone_number_id: z.string() }).optional(),
            messages: z.array(z.unknown()).optional(),
            statuses: z
              .array(
                z.object({
                  id: z.string(),
                  status: z.string(),
                  pricing: z
                    .object({ billable: z.boolean().optional(), type: z.string().optional() })
                    .optional(),
                }),
              )
              .optional(),
          }),
        }),
      ),
    }),
  ),
});
export function robertoRouter(db: Pool, config = readWhatsApp, send = fetch) {
  const router = express.Router();
  router.get('/', (req, res) => {
    const cfg = config();
    if (!cfg) return res.sendStatus(404);
    const challenge = req.query['hub.challenge'];
    if (
      req.query['hub.mode'] !== 'subscribe' ||
      !equal(req.query['hub.verify_token'], cfg.verifyToken) ||
      typeof challenge !== 'string' ||
      !/^\d{1,100}$/.test(challenge)
    )
      return res.sendStatus(403);
    return res.type('text/plain').send(challenge);
  });
  router.post(
    '/',
    express.raw({ type: 'application/json', limit: '256kb', inflate: false }),
    (req, res) => {
      const cfg = config();
      if (!cfg) return res.sendStatus(404);
      if (
        !Buffer.isBuffer(req.body) ||
        !equal(
          req.get('X-Hub-Signature-256'),
          'sha256=' + createHmac('sha256', cfg.appSecret).update(req.body).digest('hex'),
        )
      )
        return res.sendStatus(403);
      let parsed;
      try {
        parsed = payload.parse(JSON.parse(req.body.toString()));
      } catch {
        return res.sendStatus(400);
      }
      void (async () => {
        for (const entry of parsed.entry)
          for (const { field, value } of entry.changes) {
            if (field !== 'messages' || value.metadata?.phone_number_id !== cfg.senderId) continue;
            for (const status of value.statuses ?? []) {
              if (status.pricing?.billable === true || status.pricing?.type === 'regular')
                await db.query('UPDATE roberto_wa_guard SET halted=true');
              if (['read', 'delivered', 'failed'].includes(status.status))
                await db.query(
                  "UPDATE roberto_wa_out SET state=$2 WHERE remote_id=$1 AND state<>'delivered'",
                  [status.id, status.status === 'failed' ? 'failed' : 'delivered'],
                );
            }
            for (const item of value.messages ?? []) {
              const result = message.safeParse(item);
              if (result.success) await incoming(db, cfg, result.data, new Date(), send);
            }
          }
        res.sendStatus(200);
      })().catch(() => res.sendStatus(503));
    },
  );
  return router;
}
