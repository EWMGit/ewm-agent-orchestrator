import crypto from 'node:crypto';

export function computeFindingFingerprint(params: {
  category: string;
  targetRef: string;
  symbol?: string;
  title: string;
}): string {
  // Normalizza il path rimuovendo i numeri di riga (es. "foo.ts:120-130" -> "foo.ts")
  // cosi aggiungere righe in cima al file non rompe la deduplica dei falsi positivi
  const normalizedTarget = params.targetRef
    .trim()
    .toLowerCase()
    .replace(/:\d+(-\d+)?$/, '');

  const normalizedSymbol = (params.symbol ?? '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_.-]/g, '');

  const normalizedTitleKey = params.title
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2)
    .slice(0, 6)
    .sort()
    .join('_');

  const raw = `${params.category.toLowerCase()}|${normalizedTarget}|${normalizedSymbol || normalizedTitleKey}`;
  return crypto.createHash('sha256').update(raw).digest('hex').slice(0, 32);
}
