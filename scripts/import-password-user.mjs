// Migration test: Supabase password user -> export bcrypt hash -> import into Zitadel -> login via Zitadel with the old password.
// Run with: node --env-file=.env.app-a scripts/import-password-user.mjs <email> [--delete]   (--delete replaces an existing Supabase user of that email)
// Needs in the env file: ZITADEL_PAT (service user token with org user-manager rights) and either
// SUPABASE_ACCESS_TOKEN (dashboard account token, used to read auth.users) or IMPORT_HASH (hash pasted from the SQL editor).
import { writeFileSync } from 'node:fs'
const { VITE_SUPABASE_URL: url, SUPABASE_SERVICE_ROLE_KEY: key, VITE_ZITADEL_ISSUER: issuer, ZITADEL_PAT: pat, SUPABASE_ACCESS_TOKEN: accessToken, IMPORT_HASH: pastedHash } = process.env
const email = process.argv[2]
if (!email) { console.error('usage: <email>'); process.exit(1) }
if (!pat) { console.error('Missing ZITADEL_PAT'); process.exit(1) }
if (!accessToken && !pastedHash) { console.error('Need SUPABASE_ACCESS_TOKEN or IMPORT_HASH'); process.exit(1) }
const ok = async (r) => { const j = await r.json().catch(() => ({})); if (!r.ok) { console.error(r.status, JSON.stringify(j)); process.exit(1) } return j }

// 1. Password user in Supabase project A (recreated if present)
const sb = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }
const { users } = await ok(await fetch(`${url}/auth/v1/admin/users?per_page=1000`, { headers: sb }))
const existing = users.find((u) => u.email === email)
if (existing && !process.argv.includes('--delete')) { console.error(`${email} already exists in ${url}; rerun with --delete to replace it`); process.exit(1) }
if (existing) await fetch(`${url}/auth/v1/admin/users/${existing.id}`, { method: 'DELETE', headers: sb })
const password = crypto.randomUUID().replace(/-/g, '').slice(0, 16)
const created = await ok(await fetch(`${url}/auth/v1/admin/users`, { method: 'POST', headers: sb, body: JSON.stringify({ email, password, email_confirm: true }) }))
writeFileSync('.poc-import-user.txt', `email=${email}\npassword=${password}\nexpected_supabase_uuid=${created.id}\n`)
console.log(`Supabase user ${created.id} created with a password (saved to .poc-import-user.txt)`)

// 2. Export the bcrypt hash Supabase stored
let hash = pastedHash
if (!hash) {
  const ref = new URL(url).hostname.split('.')[0]
  const rows = await ok(await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
    method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ query: `select encrypted_password from auth.users where id = '${created.id}'` }),
  }))
  hash = rows[0]?.encrypted_password
}
if (!hash?.startsWith('$2')) { console.error('Hash is not bcrypt:', hash); process.exit(1) }
console.log(`Exported hash ${hash.slice(0, 7)}… (cost ${hash.split('$')[2]})`)

// 3. Import into Zitadel with the hash untouched (v1 ImportHumanUser)
const imported = await ok(await fetch(`${issuer}/management/v1/users/human/_import`, {
  method: 'POST', headers: { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' },
  body: JSON.stringify({
    userName: email,
    profile: { firstName: 'Import', lastName: 'Test', displayName: 'Import Test' },
    email: { email, isEmailVerified: true },
    hashedPassword: { value: hash, algorithm: 'bcrypt' },
    passwordChangeRequired: false,
  }),
}))
console.log(`Zitadel user ${imported.userId} imported with the Supabase hash`)
console.log(`Now log in to App A as ${email} with the password in .poc-import-user.txt; expect supabase_user_id ${created.id}`)
