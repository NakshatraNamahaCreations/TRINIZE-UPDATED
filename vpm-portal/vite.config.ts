import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig, loadEnv } from 'vite'

/** the Content-Security-Policy Netlify sends (public/_headers), so `vite preview` runs under the same policy */
function csp(api: string) {
  const line = readFileSync(new URL('./public/_headers', import.meta.url), 'utf8').split('\n').find(l => l.trim().startsWith('Content-Security-Policy:'))
  let policy = line ? line.split('Content-Security-Policy:')[1]!.trim() : ''
  // a local API isn't the live one: allowed too, in the preview only
  if (api) { const o = new URL(api).origin; policy = policy.replace(/(connect-src [^;]*)/, `$1 ${o}`).replace(/(img-src [^;]*)/, `$1 ${o}`) }
  return policy
}

// https://vite.dev/config/
export default defineConfig(({ mode }) => {
  const api = loadEnv(mode, process.cwd(), '').VITE_API_URL ?? ''
  // sign-in goes to the console's own address so its session cookie is first-party (src/lib/api.ts);
  // on Netlify, public/_redirects forwards it to the API — here the dev and preview servers do
  const proxy = api ? { '/v1/auth': { target: api, changeOrigin: true } } : undefined
  return {
    plugins: [react()],
    server: { proxy, port: 5175, strictPort: true },
    preview: { proxy, headers: { 'Content-Security-Policy': csp(api) } },
  }
})
