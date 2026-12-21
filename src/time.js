/**
 * An API timestamp as a UTC SQL date-time. Jira answers in the site's or person's time zone ("...T14:45:53.449-0500") and
 * Confluence in UTC ("...Z"); which decision came first can only be compared once both are in UTC.
 */
export function utcSql(stamp) {
  if (!stamp) return '';
  const d = new Date(String(stamp).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return Number.isNaN(d.getTime()) ? '' : d.toISOString().slice(0, 19).replace('T', ' ');
}
