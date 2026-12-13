/**
 * Validates that an external link uses a safe HTTP(S) protocol before binding it to an anchor href.
 * Prevents unexpected script or data URI navigation from untrusted or cached records.
 */
export function toSafeHttpUrl(raw?: string | null): string | undefined {
  if (!raw || typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return undefined;
    }
    return parsed.toString();
  } catch {
    return undefined;
  }
}
