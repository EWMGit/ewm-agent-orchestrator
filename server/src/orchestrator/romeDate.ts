const calendar = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Rome', year: 'numeric', month: '2-digit', day: '2-digit',
});
export function romeDate(at = new Date(), days = 0) {
  const local = calendar.format(at);
  if (!days) return local;
  const day = new Date(local + 'T00:00:00Z');
  day.setUTCDate(day.getUTCDate() + days);
  return day.toISOString().slice(0, 10);
}
