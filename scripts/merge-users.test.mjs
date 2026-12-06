import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeByEmail } from './merge-users.mjs'

test('one user per email, hash from the most recent sign-in, verified if any app verified', () => {
  const out = mergeByEmail([
    { project: 'a', email: 'Ann@Example.com', encrypted_password: '$2a$old', last_sign_in_at: '2025-01-01', email_confirmed_at: null },
    { project: 'b', email: 'ann@example.com', encrypted_password: '$2a$new', last_sign_in_at: '2025-06-01', email_confirmed_at: '2025-06-01', raw_user_meta_data: { full_name: 'Ann B' } },
    { project: 'c', email: 'ann@example.com', encrypted_password: null, last_sign_in_at: '2025-09-01' },
    { project: 'a', email: 'bob@example.com', encrypted_password: '$2a$bob', created_at: '2024-01-01' },
    { project: 'a', email: null, encrypted_password: '$2a$ghost' },
  ])
  assert.equal(out.length, 2)
  const ann = out.find((u) => u.email === 'ann@example.com')
  assert.equal(ann.encrypted_password, '$2a$new', 'social-only sign-in in c must not drop the hash from b')
  assert.equal(ann.email_verified, true)
  assert.equal(ann.name, 'Ann B')
  assert.deepEqual(ann.projects, ['a', 'b', 'c'])
  const bob = out.find((u) => u.email === 'bob@example.com')
  assert.equal(bob.email_verified, false)
  assert.equal(bob.name, 'bob')
})
