import { z } from 'zod';
import { checkCrmRead, contactHistory, dueContacts, readTaskBoard, searchContactNames } from './commercialSources.js';
import { crmPriorities } from './robertoCrmPriorities.js';
import { romeDate } from './romeDate.js';

export const crmReadRequest = z.discriminatedUnion('action', [
  z.object({ action: z.literal('contacts'), terms: z.array(z.string().trim().min(2).max(100)).min(1).max(9) }).strict(),
  z.object({ action: z.literal('history'), id: z.string().uuid() }).strict(),
  z.object({ action: z.literal('deadlines') }).strict(),
  z.object({ action: z.literal('taskBoard') }).strict(),
  z.object({ action: z.literal('priorities'), today: z.boolean().optional() }).strict(),
]);

type Request = z.input<typeof crmReadRequest>;
type Contacts = Awaited<ReturnType<typeof searchContactNames>>;
type History = Omit<NonNullable<Awaited<ReturnType<typeof contactHistory>>>, 'email'> | null;
export function readCrm(request: Extract<Request,{action:'contacts'}>, at?: Date): Promise<Contacts>;
export function readCrm(request: Extract<Request,{action:'history'}>, at?: Date): Promise<History>;
export function readCrm(request: Extract<Request,{action:'deadlines'}>, at?: Date): ReturnType<typeof dueContacts>;
export function readCrm(request: Extract<Request,{action:'priorities'}>, at?: Date): Promise<string>;
export function readCrm(request: Extract<Request,{action:'taskBoard'}>, at?: Date): ReturnType<typeof readTaskBoard>;
export async function readCrm(request: z.input<typeof crmReadRequest>, at = new Date()) {
  const query = crmReadRequest.parse(request);
  switch (query.action) {
    case 'contacts':
      if (!await checkCrmRead()) return [];
      return searchContactNames(query.terms);
    case 'history': {
      const row = await contactHistory(query.id);
      if (!row) return null;
      const { title, company, status, relationship, timeline } = row;
      return { title, company, status, relationship, timeline };
    }
    case 'taskBoard':
      return readTaskBoard(romeDate(at));
    case 'deadlines':
      return dueContacts(romeDate(at));
    case 'priorities':
      return crmPriorities(query.today ? romeDate(at) : undefined);
  }
}

const crm = /\b(?:crm|follow[ -]?up)\b/iu;

export function asksForCrmDeadlines(question: string) {
  return crm.test(question)
    && /\b(?:scadenz\w*|scadut\w*|in ritardo|arretrat\w*)\b/iu.test(question)
    && /\b(?:quant\w*|riepilogo|conteggio|totale)\b/iu.test(question);
}

export function asksForTodayTasks(question: string) {
  return /\boggi\b/iu.test(question)
    && /\b(?:task|attivit[àa]|follow[ -]?up|cose da fare|promemoria)(?![\p{L}\p{N}])/iu.test(question)
    && /\b(?:che|qual[ei]|ho|mie|fare|priorit[àa]|elencami|mostrami)(?![\p{L}\p{N}])/iu.test(question)
    && !/\b(?:con|client[ei]|aziend[ae]|gare|dossier|srr)\b/iu.test(question);
}

export function taskBoardFollowUp(question: string, previousAnswer: string) {
  if (!previousAnswer.startsWith('Eco CRM · Task aperte')) return;
  if (!/\b(?:dettagli|spiegami|approfondisci|quell[ei]|quest[ei]|scadut\w*)\b/iu.test(question)) return;
  if (/\b(?:in ritardo|scadut\w*)\b/iu.test(question)) return 'overdue';
  if (/\boggi\b/iu.test(question)) return 'today';
  return 'both';
}
