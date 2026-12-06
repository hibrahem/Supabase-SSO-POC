// Pure merge rule from the RFC: one Zitadel user per email across apps; keep the password hash from the most recent sign-in.
export function mergeByEmail(rows) {
  const byEmail = new Map()
  for (const r of rows) {
    const email = r.email?.trim().toLowerCase()
    if (!email) continue
    const current = byEmail.get(email)
    const newer = !current || lastSeen(r) > lastSeen(current)
    const hash = r.encrypted_password?.startsWith('$2') ? r.encrypted_password : null
    const merged = {
      email,
      // newest sign-in wins the hash; a project with no usable hash never overrides one that has it
      encrypted_password: newer ? hash ?? current?.encrypted_password ?? null : current.encrypted_password ?? hash,
      email_verified: Boolean(current?.email_verified || r.email_confirmed_at),
      name: (newer ? r.raw_user_meta_data?.full_name || r.raw_user_meta_data?.name : null) || current?.name || email.split('@')[0],
      projects: [...(current?.projects ?? []), r.project],
      last_seen: newer ? lastSeen(r) : lastSeen(current),
    }
    byEmail.set(email, merged)
  }
  return [...byEmail.values()]
}

function lastSeen(r) {
  return r.last_seen ?? Date.parse(r.last_sign_in_at ?? r.created_at ?? 0) ?? 0
}
