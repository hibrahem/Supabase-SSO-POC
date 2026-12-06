// Registers Zitadel as a custom OIDC provider on one Supabase project.
// Run with: node --env-file=.env.app-a scripts/register-provider.mjs
const { VITE_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, VITE_ZITADEL_ISSUER: issuer, VITE_ZITADEL_CLIENT_ID: clientId, ZITADEL_CLIENT_SECRET: clientSecret } = process.env
for (const [name, value] of Object.entries({ VITE_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, VITE_ZITADEL_ISSUER: issuer, VITE_ZITADEL_CLIENT_ID: clientId, ZITADEL_CLIENT_SECRET: clientSecret })) {
  if (!value || value.startsWith('<')) { console.error(`Missing ${name} in the env file`); process.exit(1) }
}

const identifier = 'custom:zitadel'
const endpoint = `${url}/auth/v1/admin/custom-providers`
const headers = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
const body = { provider_type: 'oidc', identifier, name: 'Zitadel', issuer, client_id: clientId, client_secret: clientSecret, scopes: ['openid', 'profile', 'email'] }

const existing = await fetch(endpoint, { headers }).then((r) => r.json())
const found = (existing.providers ?? existing).some?.((p) => p.identifier === identifier)

const res = found
  ? await fetch(`${endpoint}/${identifier}`, { method: 'PUT', headers, body: JSON.stringify({ issuer, client_id: clientId, client_secret: clientSecret, scopes: body.scopes }) })
  : await fetch(endpoint, { method: 'POST', headers, body: JSON.stringify(body) })
const text = await res.text()
if (!res.ok) { console.error(`${res.status} ${text}`); process.exit(1) }

console.log(`${found ? 'Updated' : 'Created'} ${identifier} on ${url}`)
console.log(`Redirect URI to set in Zitadel: ${url}/auth/v1/callback`)
