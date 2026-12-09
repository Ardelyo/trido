/**
 * Whether a tool reply tells the model it failed, and why.
 *
 * :param content: The tool message the model received.
 * :return: The reason, or null when the reply reads as a success (or as nothing).
 */
export function visibleError(content: string): string | null {
  const c = content.trim();
  if (!c) return null;
  if (/^Error/i.test(c)) return c;
  try {
    const o = JSON.parse(c);
    if (o && typeof o === 'object') {
      if (o.status && o.status !== 'succeeded') return String(o.error || o.message || o.status);
      const r = o.result;
      if (r && typeof r === 'object' && r.ok === false && typeof r.reason === 'string' && r.reason.trim()) return r.reason;
    }
  } catch { /* not JSON */ }
  return null;
}
