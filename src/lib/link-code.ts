/** Six-digit codes (`XXX-XXX`) and the `#link=` invite. Shared by the server and the page. */

const LINK_HASH_PREFIX = '#link=';

/** `XXX-XXX`, or '' when the input does not hold exactly six digits. */
export function normalizeCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const digits = raw.replace(/\D/g, '');
  if (digits.length !== 6) return '';
  return `${digits.slice(0, 3)}-${digits.slice(3)}`;
}

/** The code is in the fragment so it never reaches an HTTP request or a server log. */
export function buildLinkUrl(origin: string, code: string): string {
  return `${origin}/${LINK_HASH_PREFIX}${code}`;
}

/** Null when the hash is not a link invite, '' when it is one with a bad code. */
export function parseLinkHash(hash: string): string | null {
  if (!hash.startsWith(LINK_HASH_PREFIX)) return null;
  return normalizeCode(hash.slice(LINK_HASH_PREFIX.length));
}
