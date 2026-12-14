import { z } from 'zod';
const id=z.string().uuid();
export const draftInput = z
    .object({
      action: z.literal('draftCrm'),
      kind: z.enum([
        'task',
        'followup',
        'note',
        'contact',
        'email',
        'phone',
        'compose',
        'whatsapp',
        'calendar',
        'deal',
        'manage',
      ]),
      name: z.string().trim().min(1).max(160),
      contactId: id.optional(),
      title: z.string().trim().max(240).default(''),
      body: z.string().trim().max(3000).default(''),
      due: z.string().date().optional(),
      start: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
      end: z
        .string()
        .regex(/^([01]\d|2[0-3]):[0-5]\d$/)
        .optional(),
      priority: z.enum(['Bassa', 'Media', 'Alta', 'Urgente']).default('Media'),
      type: z.enum(['Azienda', 'Persona']).default('Azienda'),
    })
    .strict();
export function invalidDraft(p: z.output<typeof draftInput>) {
  return Boolean(((p.kind === 'contact' && !!p.contactId) ||
      (!['contact', 'whatsapp', 'manage'].includes(p.kind) && !p.title) ||
      (['whatsapp', 'compose'].includes(p.kind) && (!p.body || /[\r\n]/.test(p.title))) ||
      (p.kind === 'calendar' && (!p.due || !p.start || !p.end || p.end <= p.start)) ||
      (p.kind !== 'calendar' && (p.start || p.end)) ||
      (p.kind === 'manage' && (p.title || p.body)) ||
      (p.kind === 'email' && !z.string().email().safeParse(p.title).success) ||
      (p.kind === 'phone' && !/^[+()0-9 .-]{4,60}$/.test(p.title)) ||
      (p.kind === 'followup' && !p.due) ||
      /^</.test(p.body) ||
      (p.kind === 'contact' && p.title) ||
      (['email', 'phone'].includes(p.kind) && p.body) ||
      (p.due && !['task', 'followup', 'calendar'].includes(p.kind))));
}
