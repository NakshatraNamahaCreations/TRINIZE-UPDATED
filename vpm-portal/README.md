# Trinize · Property Manager portal

The web portal for Virtual Property Managers (VPMs): every society they manage on one screen — Today, Societies,
Visits, Inspections, Requests, Tasks, Messages, Vendors, Residents, Notices & events and Reports. It uses the same API calls as
the manager's side of the phone app (`src/lib/vpm.ts` mirrors `resident-app/src/lib/vpm.ts`).

## Signing in
The manager's mobile number and a texted code. The server starts a console session for the `vpm` scope: an HttpOnly
cookie the page can't read, ending after 30 minutes idle or 12 hours (backend `src/lib/sessions.ts`). Only a number
with a property-manager role gets a code here.

## Run
```
npm install
npm run dev          # http://localhost:5175, against VITE_API_URL in .env.development.local
npm run build        # dist/, against the live API in .env.production
```

## Deploy (Netlify)
Publish `dist/`. `public/_redirects` sends `/v1/auth/*` to the API (so the session cookie is first-party) and
everything else to `index.html`; `public/_headers` sets the CSP — change the API host in both if it moves.

The API must list the portal's address in `CORS_ORIGINS` (backend `.env`), or sign-in is refused.

## Not on the web
Check-in and check-out stay in the phone app: they need the phone's location at the society. A visit left open on an
earlier day can be finished from the portal.
