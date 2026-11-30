import { z } from 'zod';

/* Residents' mobile numbers, India and abroad.
   An Indian number is kept exactly as it always was: 10 digits, no country code ("9876543210").
   A number from anywhere else is kept with its country code and a leading + ("+447700900123"), so the two can
   never be confused and every existing account keeps working. "+91 98765 43210" is read as the Indian number. */

export const PHONE_HINT = 'Enter a 10-digit Indian mobile number, or an international number with its country code (for example +44 7700 900123).';

/** the stored form of a number, or null when it isn't a mobile number we can use */
export function normalizePhone(raw: string): string | null {
  const s = raw.trim().replace(/[\s().-]/g, '');
  if (/^[6-9]\d{9}$/.test(s)) return s;
  const m = /^(?:\+|00)(\d{7,15})$/.exec(s);
  if (!m) return null;
  const digits = m[1]!;
  if (digits.startsWith('91')) {
    const local = digits.slice(2);
    return /^[6-9]\d{9}$/.test(local) ? local : null;
  }
  // E.164: a country code never starts with 0, and the whole number is at most 15 digits
  return /^[1-9]\d{7,14}$/.test(digits) ? '+' + digits : null;
}

/** a request field holding a mobile number from India or abroad; it arrives at the route already in its stored form */
export const PhoneAny = z.string().trim().max(24).transform((v, ctx) => {
  const n = normalizePhone(v);
  if (!n) { ctx.addIssue({ code: 'custom', message: PHONE_HINT }); return z.NEVER; }
  return n;
});

/** the number as an SMS gateway wants it: country code and number, digits only ("919876543210", "447700900123") */
export const smsNumber = (stored: string) => (stored.startsWith('+') ? stored.slice(1) : '91' + stored);

/** for people to read: "+91 98765 43210", "+447700900123" */
export const showPhone = (stored: string) => (stored.startsWith('+') ? stored : `+91 ${stored.slice(0, 5)} ${stored.slice(5)}`);
