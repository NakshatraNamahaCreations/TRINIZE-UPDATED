-- =====================================================================================
-- TRINIZE — end the consoles' old sign-ins (QA S-01: "revoke previously issued refresh tokens")
--
-- Until now the Society Admin and Operator consoles kept their refresh tokens in browser storage. The new consoles
-- use an HttpOnly cookie session (table staff_sessions) instead. Once the NEW consoles are live, run this to end every
-- session the old ones created, so a token copied from a browser's storage can no longer be used.
--
-- Touches only accounts that have a password, i.e. console staff. Residents, property managers and guards sign in to
-- the phone app with a code (no password) and stay signed in. A staff member who also uses the phone app signs in
-- there again once.
--
-- Order (switch the old way off FIRST, so an old tab left open can't get new old-style tokens in between):
--   1. the server is updated (migration 0026 run) and both new consoles are deployed and checked
--   2. in backend/.env set STAFF_LEGACY_TOKENS=off, then: pm2 restart trinize
--      (from then on the consoles can only sign in with the cookie)
--   3. psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f scripts/end-legacy-console-sessions.sql
-- =====================================================================================

BEGIN;

SELECT count(*) AS old_console_sessions_to_end
FROM refresh_tokens r JOIN users u ON u.id = r.user_id
WHERE r.revoked_at IS NULL AND u.password_hash IS NOT NULL;

UPDATE refresh_tokens r SET revoked_at = now()
FROM users u
WHERE u.id = r.user_id AND r.revoked_at IS NULL AND u.password_hash IS NOT NULL;

COMMIT;
