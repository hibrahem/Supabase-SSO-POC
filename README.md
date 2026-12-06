# Supabase SSO POC

Local proof of the RFC "Central SSO for Supabase apps": two Supabase projects, one Zitadel Cloud login.
One Vite app runs twice (App A on :5173, App B on :5174) against two different Supabase projects.

## 1. Your part (once)

### Supabase, for each of the two projects
1. Create the project (free plan is fine).
2. Authentication → URL Configuration → Redirect URLs: add `http://localhost:5173/**` (project A) or `http://localhost:5174/**` (project B).
3. Settings → API: copy Project URL, anon/publishable key and service_role/secret key into `.env.app-a` / `.env.app-b` (already created from `.env.example`). Do not paste keys in chat.

### Zitadel Cloud
1. Create a free instance at zitadel.com. Its URL (for example `https://sso-poc-abc123.zitadel.cloud`) is `VITE_ZITADEL_ISSUER` in both env files.
2. Projects → create project `SSO POC`.
3. In the project, create two applications, one per Supabase project:
   - Type: **Web**. Authentication method: **Code** (client id + client secret). Not PKCE.
   - Redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback` (the register script prints it).
   - Post-logout redirect URI: `http://localhost:5173/` for A, `http://localhost:5174/` for B.
   - Turn on **Development Mode** (needed for http://localhost post-logout URIs).
   - After creation, Token settings: tick **User Info inside ID Token**.
   - Copy client id and secret into the matching env file.
4. Users → create one test user with a verified email and a password.

## 2. Run
```bash
npm install
npm run register:a   # registers custom:zitadel on project A
npm run register:b
npm run dev:a        # http://localhost:5173
npm run dev:b        # http://localhost:5174, in a second terminal
```

## 3. What to check (the RFC's spike claims)
| Claim | Steps | Expect |
| --- | --- | --- |
| Shared login page | Open http://localhost:5173/protected while logged out | Redirect to Zitadel, log in |
| Return to the page you came from | After login | You land on `/protected` in App A, not on home |
| Second app needs no password | Click "Open other app", then "Log in" | App B logs in with no form shown |
| Sign-up goes to Zitadel | Log out, click "Sign up" | Zitadel register form (`prompt=create`) |
| User keeps UUID | Create a password user in Supabase project A with the same email first, then log in via Zitadel | `supabase_user_id` on the page matches the pre-existing row |
| Logout | Click "Log out" in App A | Zitadel session ends; App B stays logged in until its session expires (known RFC gap) |

## Bulk migration (all apps at once)
`scripts/bulk-import-users.mjs` is the real migration tool. It exports `auth.users` from every project through the Supabase Management API, merges by email with the RFC rule (newest sign-in keeps the hash, verified if any app verified; `scripts/merge-users.mjs`, tested by `npm test`), and imports into Zitadel through ImportHumanUser. Users already in Zitadel are skipped by an email lookup, users with no bcrypt hash (social-only) are imported without a password.

1. Create `.env.migration` with the four variables listed in `.env.example`. The account token must belong to an Owner or Admin of every project's organization, or the export returns 403.
2. `npm run import:dry-run` exports and merges only, prints the overlap count, and writes the merged list without hashes to `bulk-import-dry-run.json`.
3. `npm run import` imports; `bulk-import-report.json` lists imported, skipped and failed emails. Rerunning is safe: existing Zitadel users are skipped.

Sequential, about 5 users a second. For hundreds of thousands of users switch to Zitadel's bulk import endpoint.

## Out of scope for this pass
Back-channel logout, mobile deep links, a volume test of the bulk import.

## Results (2026-12-06, Zitadel Cloud eu1, two free Supabase projects)
| Claim | Result |
| --- | --- |
| Shared login page | Pass. `/protected` in App A redirected to Zitadel's login. |
| Return to the page you came from | Pass. App B opened at `/protected` landed on `/protected`. |
| Second app needs no password | Pass. App B logged in with no form, same Zitadel user id, its own Supabase UUID. |
| Sign-up goes to Zitadel | Mechanism works: `prompt=create` reached Zitadel's register route. Page said "Registration disabled": enable user registration in Zitadel's login settings. |
| User keeps UUID | Pass. Covered by the password-import test below: the Zitadel login linked to the pre-existing password user, same UUID, identities `email` + `custom:zitadel`. |
| Users keep their passwords | Pass. `scripts/import-password-user.mjs` created a password user in Supabase, exported its `$2a$10$` hash and imported it into Zitadel unchanged; login through Zitadel with the old password linked to the same Supabase UUID. Needs `ZITADEL_PAT` and `SUPABASE_ACCESS_TOKEN` in the env file. |
| Logout | Partial. Supabase session ended and Zitadel ended its session, but Zitadel showed a "click an account to end the session" picker first. App B stayed logged in, as the RFC expects. |

### Findings for the RFC
- Zitadel's end-session endpoint asks the user to pick the account when the request carries no `id_token_hint`. Supabase does not expose the provider's ID token to the browser (only `provider_token`), so the one-click logout in the RFC needs either that extra click, or the ID token obtained another way.
- Self-registration is off by default on a new Zitadel instance. Turn it on in Default Settings → Login Behavior and Security.
- Zitadel's unique key is the login name, not the email: two users can share one email. The bulk import therefore checks Zitadel by email before importing; relying on the conflict error created a duplicate during the POC.
- A Supabase session cached in the browser outlives a deleted user until the access token expires. Clear site storage when re-running the UUID check.
