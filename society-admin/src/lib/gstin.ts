// same check as the server (backend/src/lib/gstin.ts) — here so a typo is caught before sending
/**
 * India's GST number (GSTIN): 15 characters — state code (2 digits), the firm's PAN (10), the registration
 * number within that PAN (1), 'Z', and a check character. The check character catches a mistyped number.
 */
const CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
export const GSTIN_SHAPE = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

/** spaces dropped, upper case: how a GSTIN is stored */
export const tidyGstin = (s: string) => s.replace(/\s+/g, '').toUpperCase();

export function gstinOk(raw: string): boolean {
  const g = tidyGstin(raw);
  if (!GSTIN_SHAPE.test(g)) return false;
  const state = Number(g.slice(0, 2));
  if (state < 1 || (state > 38 && state !== 97 && state !== 99)) return false;
  let sum = 0;
  for (let i = 0; i < 14; i++) {
    const p = CHARS.indexOf(g[i]!) * (i % 2 ? 2 : 1);
    sum += Math.floor(p / 36) + (p % 36);
  }
  return CHARS[(36 - (sum % 36)) % 36] === g[14];
}
