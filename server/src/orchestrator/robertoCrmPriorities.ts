import { crmConfigured, openFollowups } from './commercialSources.js';

export function asksForCrmPriorities(question: string) {
  return /\b(?:task|attivit[àa]|follow[ -]?up|cose da fare|promemoria)(?![\p{L}\p{N}])/iu.test(question)
    && /\b(?:crm|mie|dovrei|veloc\w*|priorit[àa]|urgenti|prima|sbrigare)(?![\p{L}\p{N}])/iu.test(question);
}

export async function crmPriorities(today?: string) {
  if (!crmConfigured()) return 'La vista in sola lettura di Eco CRM è indisponibile.';
  const rows = await openFollowups(today);
  const unique = new Set<string>();
  const suggestions: string[] = [];
  for (const {title, company, pending, next_due} of rows) {
    const name = [title, company && company !== title ? company : ''].filter(Boolean).join(' · ');
    const label = name.replace(/\s+/gu, ' ').trim().slice(0, 130);
    if (!label || unique.has(label.toLowerCase())) continue;
    unique.add(label.toLowerCase());
    const date = next_due ? next_due.split('-').reverse().join('/') : 'senza scadenza';
    suggestions.push(`${suggestions.length + 1}. ${label} · ${pending} in sospeso · ${date}`);
    if (suggestions.length === 3) break;
  }
  if (!suggestions.length) return today
    ? 'Eco CRM · Nessun contatto con prima scadenza oggi o già passata.'
    : 'Eco CRM · La vista consultata non mostra follow-up da fare.';
  return [
    today ? 'Eco CRM · Follow-up con prima scadenza oggi o già passata'
      : 'Eco CRM · Contatti da cui partire, ordinati per scadenza',
    ...suggestions,
    '',
    'Apri il primo contatto e controlla che cosa è rimasto da fare. La vista mostra le scadenze per contatto. Per sapere a chi è assegnata l’attività e quanto richiede, serve aprire il follow-up nel CRM.',
  ].join('\n');
}
