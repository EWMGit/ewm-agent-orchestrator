import { selectProducts } from './products.js';

// Only curated product text may enter outbound suggestions. Never copy case notes or source fragments.
export function outreachDraft(topic: string, score: number, issues: string[], notice?: string | null) {
  if (issues.length || notice || score < 65) return null;
  const product = selectProducts(topic, 1)[0];
  if (!product || product.id === 'EWM') return null;
  return [
    'Buongiorno,',
    'vi scriviamo da Eco Waste Management per un confronto su ' + product.name + '.',
    product.question,
    'Se il tema è di vostro interesse, possiamo organizzare una breve dimostrazione.',
    'Cordiali saluti,',
    'Ufficio commerciale · Eco Waste Management',
  ].join('\n');
}
