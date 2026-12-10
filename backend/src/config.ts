import { z } from 'zod';
import { normalizePhone } from './lib/phone.js';

/** Every setting comes from the environment and is checked once, at start-up. */
const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().default(4000),
  /** postgres://… for a real server; "pglite" (or empty in tests) for an in-process Postgres */
  DATABASE_URL: z.string().default('pglite'),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  CORS_ORIGINS: z.string().default(''),
  SMS_PROVIDER: z.enum(['console', 'msg91', 'memory']).default('console'),
  /** WhatsApp / SMS / email leaving the app. console = written to the server log (no provider connected yet) */
  MESSAGING: z.enum(['console', 'memory', 'off', 'emailjs']).default('console'),
  /** MESSAGING=emailjs: email goes out through EmailJS (dashboard.emailjs.com); WhatsApp and SMS are still only logged */
  EMAILJS_SERVICE_ID: z.string().default(''),
  EMAILJS_TEMPLATE_ID: z.string().default(''),
  EMAILJS_PUBLIC_KEY: z.string().default(''),
  EMAILJS_PRIVATE_KEY: z.string().default(''),
  /** push to phones: off = nothing leaves (the in-app list still records everything); expo = Expo's push service.
   *  Android delivery also needs the app built with a Firebase project and its FCM key uploaded to Expo. */
  PUSH: z.enum(['off', 'expo']).default('off'),
  /** optional: only if "enhanced push security" is switched on for the Expo project */
  EXPO_ACCESS_TOKEN: z.string().default(''),
  /** paying dues in the app. off = no gateway connected; mock = a stand-in gateway for development and tests */
  PAYMENTS: z.enum(['off', 'mock']).default('off'),
  MSG91_AUTH_KEY: z.string().default(''),
  MSG91_TEMPLATE_ID: z.string().default(''),
  FIXED_OTP: z.string().regex(/^\d{6}$/).or(z.literal('')).default(''),
  /**
   * whose sign-in code is sent back to the app and shown on its code screen. Empty = nobody (codes go by SMS only).
   * Comma-separated numbers = those test numbers, with no SMS. "all" = every number, and the SMS still goes too —
   * a stop-gap while SMS delivery isn't reliable: anyone who types a resident's number can then sign in as them.
   */
  SHOW_CODE_PHONES: z.string().default(''),
  PUBLIC_URL: z.string().default('http://localhost:4000'),
  /**
   * on  = the consoles may still sign in the old way (tokens in the response body, kept by the browser) — only while
   *       the new consoles are being deployed; off = console sign-in only through the HttpOnly cookie (QA S-01)
   */
  STAFF_LEGACY_TOKENS: z.enum(['on', 'off']).default('on'),
  /** staff roles that must use two-step sign-in (comma-separated; empty = optional for everyone) — QA S-02 */
  STAFF_2FA_ROLES: z.string().default('admin,committee'),
  /** off = no two-step sign-in for anyone: no code screen and no setup, even for accounts that had it on (password only) */
  STAFF_2FA: z.enum(['on', 'off']).default('on'),
  UPLOAD_DIR: z.string().default('uploads'),
  /** optional: switches the assistant, AI moderation and tone rewrite from built-in rules to an OpenAI GPT model */
  OPENAI_API_KEY: z.string().default(''),
  /** the model that answers residents' questions — quality matters most here */
  AI_MODEL: z.string().default('gpt-5.4-mini'),
  /** the model for the quick, high-volume jobs (moderation on every post, tone rewrite); defaults to AI_MODEL */
  AI_MODEL_FAST: z.string().default('gpt-5.4-nano'),
  /** reasoning effort for models that have it (gpt-5 family and later): none | minimal | low | medium | high. Empty = don't send it. */
  AI_REASONING: z.string().default('low'),
  /** each person's AI allowance (lib/quota.ts): per minute, and per India-time day. 0 = no limit. */
  AI_CHAT_PER_MINUTE: z.coerce.number().int().min(0).default(6),
  AI_CHAT_PER_DAY: z.coerce.number().int().min(0).default(60),
  AI_REWRITE_PER_MINUTE: z.coerce.number().int().min(0).default(6),
  AI_REWRITE_PER_DAY: z.coerce.number().int().min(0).default(40),
  /** the society console's assistant: ask, draft a message, triage */
  AI_STAFF_PER_MINUTE: z.coerce.number().int().min(0).default(15),
  AI_STAFF_PER_DAY: z.coerce.number().int().min(0).default(300),
  /** USD per million tokens, by model, for the AI cost report (lib/usage.ts) — JSON; empty = tokens only, no cost */
  AI_PRICES: z.string().default(''),
});

export type Config = z.infer<typeof Env> & { fixedOtp: string | null; showCodeFor: Set<string> | 'all' };

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const c = Env.parse(env);
  if (c.NODE_ENV === 'production' && c.SMS_PROVIDER !== 'msg91') throw new Error('production must send real SMS (SMS_PROVIDER=msg91)');
  if (c.MESSAGING === 'emailjs' && !(c.EMAILJS_SERVICE_ID && c.EMAILJS_TEMPLATE_ID && c.EMAILJS_PUBLIC_KEY && c.EMAILJS_PRIVATE_KEY))
    throw new Error('MESSAGING=emailjs needs EMAILJS_SERVICE_ID, EMAILJS_TEMPLATE_ID, EMAILJS_PUBLIC_KEY and EMAILJS_PRIVATE_KEY');
  if (c.NODE_ENV === 'production' && c.PAYMENTS === 'mock') throw new Error('the stand-in payment gateway (PAYMENTS=mock) must never run in production');
  // a fixed code is a staging convenience — never honoured in production
  const listed = new Set<string>();
  const showCodeFor = c.SHOW_CODE_PHONES.trim().toLowerCase() === 'all' ? 'all' as const : listed;
  if (showCodeFor !== 'all') for (const raw of c.SHOW_CODE_PHONES.split(',').map(p => p.trim()).filter(Boolean)) {
    const n = normalizePhone(raw);
    if (!n) throw new Error(`SHOW_CODE_PHONES: “${raw}” isn’t a mobile number`);
    listed.add(n);
  }
  return { ...c, fixedOtp: c.NODE_ENV === 'production' || !c.FIXED_OTP ? null : c.FIXED_OTP, showCodeFor };
}
