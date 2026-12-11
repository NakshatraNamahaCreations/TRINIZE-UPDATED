import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Deps } from '../app.js';
import { otpCodes, pushTokens, refreshTokens, staffRoles, staffSessions, unitMembers, units, users, vendors } from '../db/schema.js';
import { audit } from '../lib/audit.js';
import { jwtVerify, SignJWT } from 'jose';
import { blockedError, isBlocked, issueSession, rotateRefresh, userIdFrom } from '../lib/auth.js';
import { newSecret, otpauthUrl, verifyCode } from '../lib/totp.js';
import { hashOtp, safeEqual, sha256, sixDigits, verifyPassword } from '../lib/crypto.js';
import { badRequest, forbidden, HttpError, notFound, parse, unauthorized } from '../lib/http.js';
import { clearSessionCookie, consoleOf, cookieName, endStaffSessionByToken, IDLE_MINUTES, readCookie, refreshStaffSession, setSessionCookie, startStaffSession, type Scope } from '../lib/sessions.js';
import { PhoneAny } from '../lib/phone.js';

/** Indian (10 digits) or international (+country code) — see lib/phone.ts */
const Phone = PhoneAny;
const OTP_TTL_S = 300;
const RESEND_S = 30;
const MAX_PER_HOUR = 5;
const MAX_ATTEMPTS = 5;

export const authRoutes = ({ config, db, sms }: Deps): FastifyPluginAsync => async app => {
  const key = new TextEncoder().encode(config.JWT_SECRET);

  /* ---------- the consoles' cookie sessions (lib/sessions.ts) ---------- */
  // Secure everywhere but a developer's own machine over plain http
  const secure = config.NODE_ENV !== 'test' && !/^http:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(config.PUBLIC_URL);
  const origins = config.CORS_ORIGINS.split(',').map(o => o.trim()).filter(Boolean);
  // CSRF: a cookie request must come from a listed console (or carry no Origin at all — not a browser)
  const originOk = (req: FastifyRequest) => { const o = req.headers.origin; return !o || origins.includes(o); };
  const rolesOf = (userId: string) => db.select({ role: staffRoles.role, associationId: staffRoles.associationId, title: staffRoles.title }).from(staffRoles).where(eq(staffRoles.userId, userId));
  type Roles = Awaited<ReturnType<typeof rolesOf>>;
  /** a session is only started for the console that the account can use */
  const fits = (scope: Scope, roles: Roles) =>
    scope === 'ops' ? roles.some(r => r.role === 'operator') : scope === 'vpm' ? roles.some(r => r.role === 'vpm' && r.associationId) : roles.some(r => r.associationId);
  const NOT_FIT: Record<Scope, string> = {
    ops: 'That login isn’t a Trinize operator account. Society admins sign in at the society console.',
    admin: 'This account doesn’t manage a society. Operators sign in to the Operator console.',
    vpm: 'This number isn’t set up as a property manager, or no societies are assigned yet.',
  };
  /** roles that may not use a console without two-step sign-in (QA S-02: committees change yearly; passwords get shared) */
  const mustTwoStep = new Set(config.STAFF_2FA_ROLES.split(',').map(r => r.trim()).filter(Boolean));
  /** STAFF_2FA=off turns two-step off for every account: the password alone signs in */
  const twoStepOn = config.STAFF_2FA !== 'off';
  const needsTwoStep = (roles: Roles) => twoStepOn && roles.some(r => mustTwoStep.has(r.role));
  const TWO_STEP_NOW = 'Two-step sign-in is now required for your role. Sign in again to set it up — it takes a minute.';
  const consoleSession = async (reply: FastifyReply, scope: Scope, user: { id: string; name: string; email: string | null }, roles: Roles) => {
    const s = await startStaffSession(db, config.JWT_SECRET, user.id, scope);
    setSessionCookie(reply, scope, s.token, secure);
    // no refresh token in the body: it is in the HttpOnly cookie, out of reach of the page
    return { accessToken: s.accessToken, expiresIn: s.expiresIn, idleMinutes: IDLE_MINUTES, user: { id: user.id, name: user.name, email: user.email }, roles };
  };
  /** which way this console request signs in; refuses the old way once STAFF_LEGACY_TOKENS=off */
  const modeOf = (req: FastifyRequest): Scope | null => {
    const scope = consoleOf(req);
    if (scope && !originOk(req)) throw forbidden('This request didn’t come from a Trinize console.');
    if (!scope && config.STAFF_LEGACY_TOKENS === 'off') throw badRequest('console_update', 'Reload the page — signing in needs the latest version of the console.');
    return scope;
  };

  /** the phone-code sign-in from a console: only the property managers' portal signs in that way */
  const otpConsole = (req: FastifyRequest): 'vpm' | null => {
    const scope = consoleOf(req);
    if (!scope) return null;
    if (scope !== 'vpm') throw badRequest('wrong_console', 'This console signs in with an email and password.');
    if (!originOk(req)) throw forbidden('This request didn’t come from a Trinize console.');
    return scope;
  };

  /**
   * A number may sign in to the app only while it belongs somewhere: a verified home, a guard's post,
   * a property manager's societies, or a vendor's work orders. A number that was removed from its flat,
   * or was never added to one, is told so here — it is never let in to an app with nothing in it.
   */
  const NOT_REGISTERED = 'This number isn’t registered with a society. Ask your society office to add it to your flat.';
  const mayUseApp = async (phone: string) => {
    const [user] = await db.select({ id: users.id, name: users.name }).from(users).where(and(eq(users.phone, phone), isNull(users.deletedAt)));
    if (!user) throw new HttpError(404, 'not_registered', NOT_REGISTERED);
    const homes = await db.select({ status: unitMembers.status, code: units.code }).from(unitMembers).innerJoin(units, eq(units.id, unitMembers.unitId)).where(eq(unitMembers.userId, user.id));
    if (homes.some(h => h.status === 'active')) return user;
    const [post] = await db.select({ id: staffRoles.id }).from(staffRoles).where(and(eq(staffRoles.userId, user.id), inArray(staffRoles.role, ['guard', 'vpm']))).limit(1);
    if (post) return user;
    const [trade] = await db.select({ id: vendors.id }).from(vendors).where(eq(vendors.userId, user.id)).limit(1);
    if (trade) return user;
    // added by the flat's owner, but the office has not confirmed them yet
    if (homes.length) throw new HttpError(403, 'awaiting_verification', `Your number has been added to ${homes[0]!.code} and is waiting for the society office to verify it. You can sign in once they do.`);
    throw new HttpError(404, 'not_registered', NOT_REGISTERED);
  };
  /** Step 1: text a code to a number registered with a society. */
  app.post('/otp/request', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async req => {
    const { phone } = parse(z.object({ phone: Phone }), req.body);
    // codes cost money and could be used to spam — only a number that can actually use the app gets one
    const asked = await mayUseApp(phone);
    // the property managers' web portal: only a manager's number gets a code there
    const portal = otpConsole(req);
    if (portal && !fits(portal, await rolesOf(asked.id))) throw forbidden(NOT_FIT[portal]);

    const hourAgo = new Date(Date.now() - 3600e3);
    const recent = await db.select({ createdAt: otpCodes.createdAt }).from(otpCodes)
      .where(and(eq(otpCodes.phone, phone), gt(otpCodes.createdAt, hourAgo))).orderBy(desc(otpCodes.createdAt));
    const wait = recent[0] ? RESEND_S - Math.floor((Date.now() - recent[0].createdAt.getTime()) / 1000) : 0;
    if (wait > 0) throw new HttpError(429, 'resend_wait', `Wait ${wait} seconds before asking for a new code.`);
    // the hourly cap guards SMS cost and spam: a fixed dev code or a listed test number sends nothing, so it isn't capped
    const testNumber = config.fixedOtp !== null || (config.showCodeFor !== 'all' && config.showCodeFor.has(phone));
    if (!testNumber && recent.length >= MAX_PER_HOUR) throw new HttpError(429, 'too_many_codes', 'Too many codes requested. Try again in an hour.');

    const code = config.fixedOtp ?? sixDigits();
    await db.insert(otpCodes).values({ phone, codeHash: hashOtp(config.JWT_SECRET, phone, code), expiresAt: new Date(Date.now() + OTP_TTL_S * 1000) });
    // SHOW_CODE_PHONES: a listed test number gets its code on the screen instead of by SMS;
    // "all" shows every number its code on the screen, and the SMS still goes as well
    if (config.showCodeFor !== 'all' && config.showCodeFor.has(phone)) return { sent: false, testCode: code, expiresIn: OTP_TTL_S, resendIn: RESEND_S };
    await sms.sendOtp(phone, code);
    return { sent: true, ...(config.showCodeFor === 'all' ? { testCode: code } : {}), expiresIn: OTP_TTL_S, resendIn: RESEND_S };
  });

  /** Step 2: check the code and start a session. */
  app.post('/otp/verify', { config: { rateLimit: { max: 20, timeWindow: '1 minute' } } }, async (req, reply) => {
    const { phone, code } = parse(z.object({ phone: Phone, code: z.string().regex(/^\d{6}$/, 'The code has 6 digits') }), req.body);
    const [otp] = await db.select().from(otpCodes)
      .where(and(eq(otpCodes.phone, phone), isNull(otpCodes.consumedAt))).orderBy(desc(otpCodes.createdAt)).limit(1);
    if (!otp || otp.expiresAt.getTime() < Date.now()) throw badRequest('code_expired', 'That code has expired. Ask for a new one.');
    if (otp.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.');
    if (!safeEqual(otp.codeHash, hashOtp(config.JWT_SECRET, phone, code))) {
      await db.update(otpCodes).set({ attempts: sql`${otpCodes.attempts} + 1` }).where(eq(otpCodes.id, otp.id));
      const left = MAX_ATTEMPTS - otp.attempts - 1;
      throw badRequest('wrong_code', left > 0 ? `That code isn’t right. ${left} ${left === 1 ? 'try' : 'tries'} left.` : 'That code isn’t right. Ask for a new one.');
    }
    await db.update(otpCodes).set({ consumedAt: new Date() }).where(eq(otpCodes.id, otp.id));
    // checked again: the office may have removed them between the code being sent and typed in
    const user = await mayUseApp(phone);
    // a blocked resident is told so here, rather than signing in to an app where nothing opens
    if (await isBlocked(db, user.id)) throw blockedError();
    // the property managers' web portal: a cookie session like the other consoles, never a refresh token in the body
    const portal = otpConsole(req);
    if (portal) {
      const roles = await rolesOf(user.id);
      if (!fits(portal, roles)) throw forbidden(NOT_FIT[portal]);
      const [u] = await db.select({ id: users.id, name: users.name, email: users.email, phone: users.phone }).from(users).where(eq(users.id, user.id));
      return { ...(await consoleSession(reply, portal, { id: u!.id, name: u!.name, email: u!.email }, roles)), phone: u!.phone };
    }
    return { ...(await issueSession(db, config.JWT_SECRET, user.id)), user };
  });

  app.post('/refresh', async (req, reply) => {
    const scope = consoleOf(req);
    if (scope && !(req.body as { refreshToken?: unknown } | undefined)?.refreshToken) {
      // a console: the session token comes from its HttpOnly cookie
      if (!originOk(req)) throw forbidden('This request didn’t come from a Trinize console.');
      const token = readCookie(req, cookieName(scope));
      if (!token) throw new HttpError(401, 'no_session', 'Not signed in.');
      try {
        const r = await refreshStaffSession(db, config.JWT_SECRET, token, scope);
        if (r.token) setSessionCookie(reply, scope, r.token, secure);
        const [user] = await db.select({ id: users.id, name: users.name, email: users.email, totpEnabled: users.totpEnabled }).from(users).where(and(eq(users.id, r.userId), isNull(users.deletedAt)));
        const roles = await rolesOf(r.userId);
        // removed from the team, or the account closed, since signing in
        if (!user || !fits(scope, roles)) throw new HttpError(401, 'session_ended', 'Your access has changed. Sign in again.');
        // a session from before two-step became compulsory ends here, and the sign-in that follows sets it up
        if (scope !== 'vpm' && !user.totpEnabled && needsTwoStep(roles)) {
          await endStaffSessionByToken(db, token);
          throw new HttpError(401, 'two_step_required', TWO_STEP_NOW);
        }
        const { totpEnabled: _t, ...shown } = user;
        return { accessToken: r.accessToken, expiresIn: r.expiresIn, idleMinutes: IDLE_MINUTES, user: shown, roles };
      } catch (e) {
        if (e instanceof HttpError && e.status === 401) clearSessionCookie(reply, scope, secure);
        throw e;
      }
    }
    // the phone app: the refresh token is in the body, as before
    const { refreshToken } = parse(z.object({ refreshToken: z.string().min(20) }), req.body);
    return rotateRefresh(db, config.JWT_SECRET, refreshToken);
  });

  /** Sign out this device. Idempotent. */
  app.post('/logout', async (req, reply) => {
    const scope = consoleOf(req);
    if (scope && !(req.body as { refreshToken?: unknown } | undefined)?.refreshToken) {
      if (!originOk(req)) throw forbidden('This request didn’t come from a Trinize console.');
      const token = readCookie(req, cookieName(scope));
      if (token) await endStaffSessionByToken(db, token);
      clearSessionCookie(reply, scope, secure); // always, so the browser drops it even if the server had already ended it
      return reply.status(204).send();
    }
    const { refreshToken, pushToken } = parse(z.object({ refreshToken: z.string().min(20), pushToken: z.string().max(260).optional() }), req.body);
    const [ended] = await db.update(refreshTokens).set({ revokedAt: new Date() }).where(and(eq(refreshTokens.tokenHash, sha256(refreshToken)), isNull(refreshTokens.revokedAt)))
      .returning({ userId: refreshTokens.userId });
    // a signed-out phone gets no more pushes for this person (its token is only removed if it was theirs)
    if (ended && pushToken) await db.delete(pushTokens).where(and(eq(pushTokens.token, pushToken), eq(pushTokens.userId, ended.userId))).catch(() => {});
    return reply.status(204).send();
  });

  /**
   * Society Admin / Operator console sign-in. A console sends `x-trinize-console: admin | ops` and gets its session as an
   * HttpOnly cookie; without the header (until STAFF_LEGACY_TOKENS=off) the tokens come back in the body as before.
   */
  app.post('/staff/login', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const scope = modeOf(req);
    const { email, password } = parse(z.object({ email: z.email(), password: z.string().min(1) }), req.body);
    const [user] = await db.select().from(users).where(and(eq(users.email, email.toLowerCase()), isNull(users.deletedAt)));
    if (!user || !(await verifyPassword(password, user.passwordHash))) throw unauthorized('Email or password is incorrect.');
    const roles = await rolesOf(user.id);
    if (!roles.length) throw unauthorized('Email or password is incorrect.');
    if (scope && !fits(scope, roles)) throw new HttpError(403, 'wrong_console', NOT_FIT[scope]);
    if (twoStepOn && user.totpEnabled) {
      // password was right; a short-lived ticket lets them finish with the authenticator code
      const mfaToken = await new SignJWT({ mfa: true, ...(scope ? { scp: scope } : {}) }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuer('trinize-mfa').setExpirationTime('5m').sign(key);
      return { mfaRequired: true, mfaToken };
    }
    if (needsTwoStep(roles)) {
      // the role needs two-step and it isn't set up: no session yet — they scan a secret and confirm a code first
      if (!user.email) throw unauthorized('Email or password is incorrect.');
      const secret = user.totpSecret ?? newSecret();
      if (!user.totpSecret) await db.update(users).set({ totpSecret: secret }).where(eq(users.id, user.id));
      const setupToken = await new SignJWT({ setup: true, ...(scope ? { scp: scope } : {}) }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuer('trinize-mfa-setup').setExpirationTime('15m').sign(key);
      return { mfaSetupRequired: true, setupToken, secret, otpauthUrl: otpauthUrl(secret, user.email) };
    }
    if (scope) return consoleSession(reply, scope, user, roles);
    return { ...(await issueSession(db, config.JWT_SECRET, user.id)), user: { id: user.id, name: user.name, email: user.email }, roles };
  });

  /** second step: the 6-digit code from the authenticator app */
  app.post('/staff/mfa', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const scope = modeOf(req);
    const { mfaToken, code } = parse(z.object({ mfaToken: z.string().min(20), code: z.string().regex(/^\d{6}$/) }), req.body);
    let userId: string;
    try {
      const { payload } = await jwtVerify(mfaToken, key, { issuer: 'trinize-mfa' });
      userId = payload.sub!;
      // finished in the console it was started in
      if ((payload.scp ?? null) !== scope) throw new Error('console changed');
    } catch {
      throw unauthorized('That sign-in attempt expired. Start again.');
    }
    const [user] = await db.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
    if (!user?.totpSecret || !user.totpEnabled || !verifyCode(user.totpSecret, code)) throw unauthorized('That code isn’t right.');
    const roles = await rolesOf(user.id);
    if (scope) {
      if (!fits(scope, roles)) throw new HttpError(403, 'wrong_console', NOT_FIT[scope]);
      return consoleSession(reply, scope, user, roles);
    }
    return { ...(await issueSession(db, config.JWT_SECRET, user.id)), user: { id: user.id, name: user.name, email: user.email }, roles };
  });

  /**
   * Lost the phone with the authenticator app (QA S-02 follow-up): after the password, a one-time code is texted to
   * the mobile number on the account; entering it turns two-step off, and the sign-in carries on — straight into
   * setting it up again for a role that must have it.
   *
   * These codes are kept apart from the app's sign-in codes (their own key in otp_codes) and are always random:
   * the fixed test code never opens this door, or a password alone would be enough to undo two-step.
   */
  const recoverKey = (phone: string) => '2fa:' + phone;
  const mask = (phone: string) => phone.replace(/\d(?=\d{4})/g, '•');
  const ticketUser = async (mfaToken: string, scope: Scope | null) => {
    let userId: string;
    try {
      const { payload } = await jwtVerify(mfaToken, key, { issuer: 'trinize-mfa' });
      userId = payload.sub!;
      if ((payload.scp ?? null) !== scope) throw new Error('console changed');
    } catch {
      throw unauthorized('That sign-in attempt expired. Start again.');
    }
    const [user] = await db.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
    if (!user?.totpEnabled) throw unauthorized('That sign-in attempt expired. Start again.');
    return user;
  };
  const NO_MOBILE = 'There is no mobile number on your account to send a code to. Ask your society admin to reset your password — you then set two-step up again at the next sign-in.';
  app.post('/staff/mfa/recover/start', { config: { rateLimit: { max: 5, timeWindow: '1 minute' } } }, async req => {
    const scope = modeOf(req);
    const { mfaToken } = parse(z.object({ mfaToken: z.string().min(20) }), req.body);
    const user = await ticketUser(mfaToken, scope);
    if (!user.phone) throw badRequest('no_mobile', NO_MOBILE);
    const k = recoverKey(user.phone);
    const recent = await db.select({ createdAt: otpCodes.createdAt }).from(otpCodes)
      .where(and(eq(otpCodes.phone, k), gt(otpCodes.createdAt, new Date(Date.now() - 3600e3)))).orderBy(desc(otpCodes.createdAt));
    const wait = recent[0] ? RESEND_S - Math.floor((Date.now() - recent[0].createdAt.getTime()) / 1000) : 0;
    if (wait > 0) throw new HttpError(429, 'resend_wait', `Wait ${wait} seconds before asking for a new code.`);
    if (recent.length >= 3) throw new HttpError(429, 'too_many_codes', 'Too many codes requested. Try again in an hour, or ask your society admin to reset your password.');
    const code = sixDigits();
    await db.insert(otpCodes).values({ phone: k, codeHash: hashOtp(config.JWT_SECRET, k, code), expiresAt: new Date(Date.now() + OTP_TTL_S * 1000) });
    await sms.sendOtp(user.phone, code);
    return { sent: true, to: mask(user.phone), expiresIn: OTP_TTL_S, resendIn: RESEND_S };
  });
  app.post('/staff/mfa/recover/finish', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const scope = modeOf(req);
    const { mfaToken, code } = parse(z.object({ mfaToken: z.string().min(20), code: z.string().regex(/^\d{6}$/, 'The code has 6 digits') }), req.body);
    const user = await ticketUser(mfaToken, scope);
    if (!user.phone) throw badRequest('no_mobile', NO_MOBILE);
    const k = recoverKey(user.phone);
    const [otp] = await db.select().from(otpCodes).where(and(eq(otpCodes.phone, k), isNull(otpCodes.consumedAt))).orderBy(desc(otpCodes.createdAt)).limit(1);
    if (!otp || otp.expiresAt.getTime() < Date.now()) throw badRequest('code_expired', 'That code has expired. Ask for a new one.');
    if (otp.attempts >= MAX_ATTEMPTS) throw new HttpError(429, 'too_many_attempts', 'Too many wrong tries. Ask for a new code.');
    if (!safeEqual(otp.codeHash, hashOtp(config.JWT_SECRET, k, code))) {
      await db.update(otpCodes).set({ attempts: sql`${otpCodes.attempts} + 1` }).where(eq(otpCodes.id, otp.id));
      throw badRequest('wrong_code', 'That code isn’t right. Check the text message and try again.');
    }
    await db.update(otpCodes).set({ consumedAt: new Date() }).where(eq(otpCodes.id, otp.id));
    const roles = await rolesOf(user.id);
    if (scope && !fits(scope, roles)) throw new HttpError(403, 'wrong_console', NOT_FIT[scope]);
    // two-step is off — and every console session the old phone might still hold ends with it
    await db.update(users).set({ totpEnabled: false, totpSecret: null }).where(eq(users.id, user.id));
    await db.update(staffSessions).set({ revokedAt: new Date(), endedBy: 'revoked' }).where(and(eq(staffSessions.userId, user.id), isNull(staffSessions.revokedAt)));
    for (const aid of new Set(roles.map(r => r.associationId).filter((x): x is string => !!x))) {
      await audit(db, aid, user.id, user.name, 'Reset two-step sign-in with a code sent to their mobile');
    }
    if (needsTwoStep(roles) && user.email) {
      // the role must have it: straight into setting it up on the new phone
      const secret = newSecret();
      await db.update(users).set({ totpSecret: secret }).where(eq(users.id, user.id));
      const setupToken = await new SignJWT({ setup: true, ...(scope ? { scp: scope } : {}) }).setProtectedHeader({ alg: 'HS256' }).setSubject(user.id).setIssuer('trinize-mfa-setup').setExpirationTime('15m').sign(key);
      return { mfaSetupRequired: true, setupToken, secret, otpauthUrl: otpauthUrl(secret, user.email) };
    }
    if (scope) return consoleSession(reply, scope, user, roles);
    return { ...(await issueSession(db, config.JWT_SECRET, user.id)), user: { id: user.id, name: user.name, email: user.email }, roles };
  });

  /** the first sign-in of someone who must use two-step: the code from the app they just set up turns it on and signs them in */
  app.post('/staff/mfa/enrol', { config: { rateLimit: { max: 10, timeWindow: '1 minute' } } }, async (req, reply) => {
    const scope = modeOf(req);
    const { setupToken, code } = parse(z.object({ setupToken: z.string().min(20), code: z.string().regex(/^\d{6}$/) }), req.body);
    let userId: string;
    try {
      const { payload } = await jwtVerify(setupToken, key, { issuer: 'trinize-mfa-setup' });
      userId = payload.sub!;
      if ((payload.scp ?? null) !== scope) throw new Error('console changed');
    } catch {
      throw unauthorized('That sign-in attempt expired. Start again.');
    }
    const [user] = await db.select().from(users).where(and(eq(users.id, userId), isNull(users.deletedAt)));
    if (!user?.totpSecret) throw unauthorized('That sign-in attempt expired. Start again.');
    if (!verifyCode(user.totpSecret, code)) throw badRequest('wrong_code', 'That code isn’t right. Check the time on your phone and try again.');
    await db.update(users).set({ totpEnabled: true }).where(eq(users.id, user.id));
    const roles = await rolesOf(user.id);
    if (scope) {
      if (!fits(scope, roles)) throw new HttpError(403, 'wrong_console', NOT_FIT[scope]);
      return consoleSession(reply, scope, user, roles);
    }
    return { ...(await issueSession(db, config.JWT_SECRET, user.id)), user: { id: user.id, name: user.name, email: user.email }, roles };
  });

  /** turn on two-step sign-in: get a secret to scan, then confirm it with a code */
  app.post('/staff/2fa/setup', async req => {
    const userId = await userIdFrom(req, config.JWT_SECRET);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (!user?.email) throw unauthorized();
    if (user.totpEnabled) throw badRequest('already_enabled', 'Two-step sign-in is already on.');
    const secret = newSecret();
    await db.update(users).set({ totpSecret: secret }).where(eq(users.id, userId));
    return { secret, otpauthUrl: otpauthUrl(secret, user.email) };
  });
  app.post('/staff/2fa/enable', async req => {
    const userId = await userIdFrom(req, config.JWT_SECRET);
    const { code } = parse(z.object({ code: z.string().regex(/^\d{6}$/) }), req.body);
    const [user] = await db.select().from(users).where(eq(users.id, userId));
    if (!user?.totpSecret) throw badRequest('not_set_up', 'Start the setup first.');
    if (!verifyCode(user.totpSecret, code)) throw badRequest('wrong_code', 'That code isn’t right. Check the time on your phone and try again.');
    await db.update(users).set({ totpEnabled: true }).where(eq(users.id, userId));
    return { enabled: true };
  });

  app.get('/staff/me', async req => {
    const userId = await userIdFrom(req, config.JWT_SECRET);
    const [user] = await db.select({ id: users.id, name: users.name, email: users.email }).from(users).where(eq(users.id, userId));
    const roles = await db.select({ role: staffRoles.role, associationId: staffRoles.associationId, title: staffRoles.title }).from(staffRoles).where(eq(staffRoles.userId, userId));
    if (!user || !roles.length) throw unauthorized();
    return { user, roles };
  });
};
