type Signal = { company: string; notice?: string; award?: string };
export function nextCheck(c: Signal, issues: string[], score: number) {
  const has = (text: string) => issues.some(i => i.includes(text));
  const plan = (owner: string, task: string, retry = false) => ({owner, task, retry});
  if (has('Importo') || has('Azione dichiarata'))
    return plan('Roberto', 'Verificare manualmente promesse e azioni dichiarate prima di procedere.');
  if (has('Termine oggi')) return plan('Laura', 'Verificare subito ora e proroghe sul portale ufficiale. Nessuna azione automatica.');
  if (has('Termine')) return plan('Laura', 'Controllare proroghe o esito sul portale della gara.');
  if (has('rettifiche')) return plan('Laura', 'Confrontare le versioni ufficiali e verificare stato e termine.');
  if (has('CRM')) return plan('Mimmo', 'Verificare disponibilità CRM e identità tramite sede e partita IVA.');
  if (/^(TPA|ORG|LOT)-\d+$/i.test(c.company)) return plan('Laura', 'Risolvere il codice nella sezione organizzazioni.');
  if (has('numerici')) return plan('Verificatore', 'Correggere i riferimenti usando solo numeri presenti.', true);
  if (issues.length) return plan('Laura', c.notice
    ? 'Recuperare capitolato e requisiti del lotto. Distinguere le ipotesi dai requisiti.'
    : c.award ? 'Verificare operatore, lotto, decorrenza e durata nell’atto di affidamento.'
    : 'Cercare una fonte primaria che identifichi impresa e servizio.', true);
  if (c.notice) return plan('Maria', 'Esaminare il capitolato e controllare il termine prima di valutare la gara.');
  return score >= 65 ? plan('Roberto', 'Sottoporre la proposta alla direzione.')
    : plan('Laura', 'Monitorare nuovi elementi sul servizio.');
}
