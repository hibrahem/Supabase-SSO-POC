// Bulk migration: export auth.users from every Supabase project, merge by email, import into Zitadel.
// Run with: node --env-file=.env.migration scripts/bulk-import-users.mjs [--dry-run]
// Env: SUPABASE_ACCESS_TOKEN (account token, Management API), SUPABASE_PROJECT_REFS (comma list of project refs),
//      VITE_ZITADEL_ISSUER, ZITADEL_PAT (service user with Org User Manager). --dry-run exports, merges and reports only.
import { writeFileSync } from 'node:fs'
import { mergeByEmail } from './merge-users.mjs'

const { SUPABASE_ACCESS_TOKEN: accessToken, SUPABASE_PROJECT_REFS: refs, VITE_ZITADEL_ISSUER: issuer, ZITADEL_PAT: pat } = process.env
const dryRun = process.argv.includes('--dry-run')
for (const [name, value] of Object.entries({ SUPABASE_ACCESS_TOKEN: accessToken, SUPABASE_PROJECT_REFS: refs, VITE_ZITADEL_ISSUER: issuer, ZITADEL_PAT: pat })) {
  if (!value && !(dryRun && name === 'ZITADEL_PAT')) { console.error(`Missing ${name}`); process.exit(1) }
}

// 1. Export, 1000 rows a page per project
const PAGE = 1000
async function exportUsers(ref) {
  const rows = []
  for (let offset = 0; ; offset += PAGE) {
    const res = await fetch(`https://api.supabase.com/v1/projects/${ref}/database/query`, {
      method: 'POST', headers: { Authorization: `Bearer ${accessToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: `select email, encrypted_password, email_confirmed_at, last_sign_in_at, created_at, raw_user_meta_data
        from auth.users where deleted_at is null and email is not null order by created_at limit ${PAGE} offset ${offset}` }),
    })
    const page = await res.json()
    if (!res.ok) { console.error(`Export from ${ref} failed:`, res.status, JSON.stringify(page)); process.exit(1) }
    rows.push(...page.map((r) => ({ ...r, project: ref })))
    if (page.length < PAGE) break
  }
  console.log(`${ref}: ${rows.length} users`)
  return rows
}
const exported = (await Promise.all(refs.split(',').map((r) => exportUsers(r.trim())))).flat()

// 2. Merge
const users = mergeByEmail(exported)
const overlap = users.filter((u) => u.projects.length > 1).length
const noHash = users.filter((u) => !u.encrypted_password).length
console.log(`${exported.length} rows -> ${users.length} unique emails; ${overlap} in more than one app; ${noHash} without a usable bcrypt hash (imported without password)`)
if (dryRun) { writeFileSync('bulk-import-dry-run.json', JSON.stringify(users.map(({ encrypted_password, ...u }) => ({ ...u, has_hash: Boolean(encrypted_password) })), null, 2)); console.log('Dry run: no import. Merged list (without hashes) in bulk-import-dry-run.json'); process.exit(0) }

// 3. Import into Zitadel, one by one
// shortcut: sequential requests, roughly 5 users a second; fine for tens of thousands, switch to Zitadel's bulk import for 500,000+
const zitadel = { Authorization: `Bearer ${pat}`, 'Content-Type': 'application/json' }
// Zitadel allows several users with one email and only the login name is unique, so "already present" is checked by email, not by a 409
async function existsInZitadel(email) {
  const res = await fetch(`${issuer}/management/v1/users/_search`, { method: 'POST', headers: zitadel, body: JSON.stringify({ queries: [{ emailQuery: { emailAddress: email, method: 'TEXT_QUERY_METHOD_EQUALS_IGNORE_CASE' } }] }) })
  const json = await res.json()
  if (!res.ok) { console.error('Zitadel search failed:', res.status, JSON.stringify(json)); process.exit(1) }
  return (json.result ?? []).length > 0
}
const report = { imported: [], skipped: [], failed: [] }
for (const u of users) {
  if (await existsInZitadel(u.email)) { report.skipped.push(u.email); continue }
  const [firstName, ...rest] = u.name.split(' ')
  const res = await fetch(`${issuer}/management/v1/users/human/_import`, {
    method: 'POST', headers: zitadel,
    body: JSON.stringify({
      userName: u.email,
      profile: { firstName, lastName: rest.join(' ') || firstName, displayName: u.name },
      email: { email: u.email, isEmailVerified: u.email_verified },
      ...(u.encrypted_password ? { hashedPassword: { value: u.encrypted_password, algorithm: 'bcrypt' } } : {}),
      passwordChangeRequired: false,
    }),
  })
  if (res.ok) report.imported.push(u.email)
  else report.failed.push({ email: u.email, status: res.status, body: await res.text() })
}
writeFileSync('bulk-import-report.json', JSON.stringify(report, null, 2))
console.log(`Imported ${report.imported.length}, skipped ${report.skipped.length} already present, failed ${report.failed.length}. Details in bulk-import-report.json`)
if (report.failed.length) process.exit(1)
