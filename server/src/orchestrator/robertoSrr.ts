import { entities } from './srrData.js';

export function srrGovernanceAnswer(question: string, recentSrr: boolean) {
  const text = question.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  if (text.length > 500 || /\b(invia|manda|contatta|modifica|cambia|elimina|assegna|nomina|sostituisci)\b/u.test(text)) return;
  const asksWho = /\b(chi|president\w*|governance|consigl\w*|cda|vertici|vice)\b/u.test(text);
  if (!asksWho && !recentSrr && !/\bsrr\b/u.test(text)) return;
  if (!asksWho && /\b(gare|bandi|scad\w*|crm|bozze|stato|stop|attiva)\b/u.test(text)) return;

  const matches = entities.filter((entity) => {
    const [province] = entity.name.toLowerCase().split(' ');
    return new RegExp('\\b' + province + '\\b', 'u').test(text);
  });
  const detail = matches.filter((entity) => {
    const name = entity.name.toLowerCase();
    return ['metropolitana', 'nord', 'sud', 'est', 'ovest', 'eolie', 'provincia', 'kalat'].some(
      (word) => new RegExp('\\b' + word + '\\b', 'u').test(text) && name.includes(word),
    );
  });
  const candidates = detail.length ? detail : matches;
  if (!candidates.length) return;
  if (candidates.length > 1)
    return 'Roberto · Quale SRR intendi?\n' + candidates.map((entity) => '• ' + entity.name).join('\n');
  const [entity] = candidates;
  return [
    'Roberto · SRR ' + entity.name,
    'Presidenza riportata: ' + entity.chair,
    'Vicepresidenza: ' + (entity.vice || 'da verificare'),
    'Altri consiglieri identificati: ' + (entity.board || 'da verificare'),
    entity.note,
    'Fonte: ' + entity.url,
    ...('secondaryUrl' in entity && entity.secondaryUrl ? ['Stampa: ' + entity.secondaryUrl] : []),
  ].join('\n');
}
