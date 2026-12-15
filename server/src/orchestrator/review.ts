import { romeDate } from './romeDate.js';
import { nextCheck } from './commercialPlan.js';
import { risk } from './products.js';
export type Assessment = { score: number; issues: string[]; recommendation: string; checked: string };
export function assess(
  c: {
    company: string;
    notice?: string;
    award?: string;
    evidence: string;
    context?: {estrattoPrecedente?:string};
    sources: { url: string; title: string }[];
    notes: string[];
  },
  crm: string,
  deadline: string | null,
  now = new Date(),
) {
  const issues: string[] = [];
  if (c.notes.some(risk)) issues.push('Importo o promessa da validare con la direzione');
  const lei = c.sources.filter((s) => s.url.startsWith('https://search.gleif.org/#/record/'));
  const exact = lei.filter((s) => s.title.toLowerCase() === c.company.toLowerCase()).length === 1;
  const tender = Boolean(
    c.notice && c.sources.some((s) => s.url === 'https://ted.europa.eu/it/notice/' + c.notice + '/html'),
  );
  const current = tender && deadline && deadline > romeDate(now);
  const awarded =
    c.award &&
    c.sources.some(
      (s) =>
        s.title === c.company &&
        (s.url === 'https://ted.europa.eu/it/notice/' + c.award + '/html' ||
          (c.award?.startsWith('ANAC-') &&
            s.url.startsWith('https://pubblicitalegale.anticorruzione.it/bandi/'))),
    );
  if ((!exact && !tender && !awarded) || /^(TPA|ORG|LOT)-\d+$/i.test(c.company)) issues.push('Identità da verificare su una fonte univoca');
  if (c.notice && !current) issues.push(deadline === romeDate(now) ? 'Termine oggi, verificare ora e proroghe' : 'Termine assente, raggiunto o trascorso');
  const evidence=[c.evidence,c.context?.estrattoPrecedente].filter(Boolean).join('\n');
  if (/sospes|revocat|rettific|annullat|simulat|prova interna/i.test(evidence))
    issues.push('Controllare sospensioni, rettifiche o dati simulati');
  if (crm.includes('non univoco')) issues.push('Abbinamento CRM da verificare');
  if (!crm.startsWith('Possibili corrispondenze')) issues.push('CRM non verificato');
  if (c.notes.some((n) => [...n.matchAll(/\[(\d+)\]/g)].some((m) => +m[1] < 1 || +m[1] > c.sources.length)))
    issues.push('Riferimenti numerici fuori elenco');
  if (c.notes.some((n) => /ho inviato|ho contattato|ho modificato|ho creato un task/i.test(n)))
    issues.push('Azione dichiarata senza riscontro');
  if (!/^RISCONTRO\b/i.test(c.notes.at(-1)?.trim() ?? ''))
    issues.push('Il verificatore richiede approfondimenti');
  const fit = evidence.split('\n').some(line=>
    /rfid|tarip|pesatur|gestionale|digitalizz|software|tracciabilit|contact.center/i.test(line) &&
    !/\b(non|senza|nessun[oa]?|esclus[oaie])\b/i.test(line));
  const score =
    (exact || tender || awarded ? 20 : 0) +
    (current ? 25 : 0) +
    (fit ? 25 : 0) +
    (c.sources.length > 1 ? 10 : 0) +
    (/riscontro esatto/i.test(crm) ? 20 : 0);
  return {
    score,
    next: nextCheck(c, issues, score),
    issues,
    recommendation: issues.length ? 'Rivedere' : score >= 65 ? 'Valutare in direzione' : 'Monitorare',
    checked: now.toISOString(),
  };
}
